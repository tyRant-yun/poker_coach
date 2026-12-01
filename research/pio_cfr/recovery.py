"""Read-only access and complete structural recovery of the observed HU profile.

Candidate frequencies and reach factors are explicitly assumption-dependent.
No recovered value is admitted to product strategy or labelled action EV.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import math
import mmap
from pathlib import Path
import struct

from .legacy import iter_records, root_metadata
from .reconstruct import reconstruct_preflop


class CfrReader:
    def __init__(self, path):
        self.path = Path(path)
        self.source = self.path.open("rb")
        try:
            self.data = mmap.mmap(self.source.fileno(), 0, access=mmap.ACCESS_READ)
            self.metadata = root_metadata(self.data)
        except Exception:
            if hasattr(self, "data"):
                self.data.close()
            self.source.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.data.close()
        self.source.close()

    def records(self):
        return iter_records(self.data)

    def root_ranges(self):
        values = struct.unpack_from("<2652f", self.data, self.metadata["rangeOffset"])
        return [list(values[:1326]), list(values[1326:])]

    def raw_strategy(self, record):
        h = record.header
        if h.kind not in (0, 1) or h.board_count >= 4:
            return None
        if not record.strategy_bytes:
            return []
        flat = struct.unpack_from(f"<{record.strategy_bytes // 2}H", self.data, record.strategy_offset)
        return [list(flat[start:start + h.hands]) for start in range(0, len(flat), h.hands)]

    def raw_cache(self, record):
        if not record.cache_bytes:
            return None
        offset = record.cache_offset
        values = struct.unpack_from("<5304f", self.data, offset + 4)
        return dict(flags=struct.unpack_from("<I", self.data, offset)[0],
                    planes=[list(values[i:i + 1326]) for i in range(0, 5304, 1326)],
                    opaqueTailHex=self.data[offset + 21220:offset + 21284].hex(),
                    semantics="unidentified; not action EV")

    def raw_extra(self, record):
        if not record.extra_bytes:
            return None
        return self.data[record.extra_offset:record.extra_offset + record.extra_bytes]


def candidate_strategy(raw, children, hands):
    if len(raw) != children - 1 or any(len(row) != hands for row in raw):
        raise ValueError("raw strategy dimensions do not match node")
    residual = [65535 - sum(row[i] for row in raw) for i in range(hands)]
    invalid = [i for i, value in enumerate(residual) if value < 0]
    return dict(status="invalid-under-hypothesis" if invalid else "unverified-candidate",
                hypothesis="action-major unsigned16 /65535; final action residual",
                invalidColumns=invalid,
                probabilities=None if invalid else [[v / 65535 for v in row] for row in [*raw, residual]],
                strategySemanticsCertified=False)


def add_candidate_ranges(model, strategies, root_ranges):
    """Return separate player reach factors, not blocker-adjusted marginal ranges."""
    all_one = all(value == 1 for row in root_ranges for value in row)
    nodes = {node["index"]: node for node in model["nodes"]}
    for node in model["nodes"]:
        parent = nodes.get(node["parentIndex"])
        if parent is None:
            factors = [[1.0] * 169 for _ in range(2)] if all_one else None
        else:
            factors = parent["candidateReachFactorsByClass"]
            strategy = strategies.get(parent["index"], {}).get("probabilities")
            if factors is None or strategy is None:
                factors = None
            else:
                factors = [row.copy() for row in factors]
                actor = parent["actor"]
                factors[actor] = [a * b for a, b in zip(factors[actor], strategy[node["childIndex"]])]
        node["candidateReachFactorsByClass"] = factors
        node["candidateRangeStatus"] = "unverified-player-reach-factors" if factors is not None else "unavailable-ancestor-or-nonuniform-root"
    return model


def candidate_combo_ranges(node, class_order, hand_order, board):
    """Prepare full1326 factors for a NEW research model, never source certification.

    Zeroing a board-conflicting combo is exact card removal. An unavailable
    ancestor is rejected instead of being replaced with zero/uniform weights.
    """
    from .oracle import hand_class
    ranks = "23456789TJQKA"
    cards = {rank + suit for rank in ranks for suit in "cdhs"}
    if len(board) not in (0, 3, 4, 5) or len(set(board)) != len(board) or not set(board) <= cards:
        raise ValueError("invalid board")
    if len(hand_order) != 1326 or len({frozenset((hand[:2], hand[2:])) for hand in hand_order}) != 1326:
        raise ValueError("complete distinct1326 combos required")
    factors = node.get("candidateReachFactorsByClass")
    if factors is None or len(factors) != 2 or any(len(row) != 169 for row in factors):
        raise ValueError("candidate ancestor factors unavailable")
    if any(not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 <= value <= 1 for row in factors for value in row):
        raise ValueError("invalid candidate factor")
    if len(class_order) != 169 or len(set(class_order)) != 169:
        raise ValueError("169 candidate classes required")
    class_index = {value: index for index, value in enumerate(class_order)}
    indices = [class_index[hand_class(hand)] for hand in hand_order]
    live = [hand[:2] not in board and hand[2:] not in board for hand in hand_order]
    weights = [[row[i] if valid else 0.0 for i, valid in zip(indices, live)] for row in factors]
    ip_card_mass = {card: 0.0 for card in cards}
    ip_total = sum(weights[1])
    for hand, weight in zip(hand_order, weights[1]):
        ip_card_mass[hand[:2]] += weight
        ip_card_mass[hand[2:]] += weight
    compatible_ip = [max(0.0, ip_total - ip_card_mass[hand[:2]] - ip_card_mass[hand[2:]] + ip_weight)
                     for hand, ip_weight in zip(hand_order, weights[1])]
    joint = sum(oop * ip for oop, ip in zip(weights[0], compatible_ip))
    return dict(schema="riverline-research-range-assumption/1",
                status="unverified-assumption-range" if joint > 0 else "unavailable-zero-joint-reach",
                board=list(board), handOrder=hand_order, playerReachFactors=weights,
                compatibleJointMass=joint, independentMarginals=False,
                sourcePath=node["path"], sourceNodeOffset=node["offset"],
                sourcePot=node["pot"], sourceRemainingStacks=node["remainingStacks"],
                strategySemanticsCertified=False, nativeSolverInput=False, admittedToProduct=False,
                purpose="new explicitly assumed range study; not a recovered Pio postflop answer")


def recover_file(source, destination, class_order):
    """Write a new recovery directory. Its raw vectors remain source-backed.

    A failed/unsupported file leaves only a clearly marked partial directory;
    the final manifest is written only after strict EOF/child closure succeeds.
    """
    source, destination = Path(source), Path(destination)
    if len(class_order) != 169 or len(set(class_order)) != 169:
        raise ValueError("expected169 distinct candidate classes")
    destination.mkdir(parents=True, exist_ok=False)
    marker = destination / "STATUS.json"
    marker.write_text(json.dumps(dict(status="incomplete", source=str(source.resolve()))) + "\n", encoding="utf-8")
    counts, statuses = {}, {}
    preflop, strategy_rows, splits = [], {}, {}
    with CfrReader(source) as reader, gzip.open(destination / "nodes.jsonl.gz", "wt", encoding="utf-8", compresslevel=1) as output:
        root_ranges = reader.root_ranges()
        metadata = dict(reader.metadata)
        source_sha = hashlib.sha256(reader.data).hexdigest()
        total = caches = raw_values = 0
        for index, record in enumerate(reader.records()):
            h = record.header
            row = dict(index=index, header=dict(offset=h.offset, kind=h.kind, kindWord=h.kind_word,
                       board=h.board, boardCount=h.board_count, contributions=h.contributions,
                       children=h.children, hands=h.hands, opaque=h.opaque), end=record.end,
                       parentIndex=record.parent_index, childIndex=record.child_index,
                       action=record.action, actionRole=record.action_role,
                       strategyOffset=record.strategy_offset, strategyBytes=record.strategy_bytes,
                       cacheOffset=record.cache_offset, cacheBytes=record.cache_bytes,
                       extraOffset=record.extra_offset, extraBytes=record.extra_bytes,
                       strategyStatus=record.strategy_status, fullRaiseIncrement=record.full_raise_increment)
            output.write(json.dumps(row, separators=(",", ":")) + "\n")
            total += 1
            key = f"{h.kind}:{h.board_count}"
            counts[key] = counts.get(key, 0) + 1
            statuses[record.strategy_status] = statuses.get(record.strategy_status, 0) + 1
            caches += bool(record.cache_bytes)
            raw_values += record.strategy_bytes // 2
            if h.board_count == 0:
                preflop.append(dict(index=index, offset=h.offset, end=record.end, kind=h.kind,
                                    contributions=list(h.contributions), children=h.children, hands=h.hands,
                                    parentIndex=record.parent_index, childIndex=record.child_index,
                                    action=record.action, actionRole=record.action_role,
                                    strategyOffset=record.strategy_offset, strategyBytes=record.strategy_bytes))
                if h.kind in (0, 1):
                    raw = reader.raw_strategy(record)
                    strategy_rows[index] = dict(rawU16=raw, **candidate_strategy(raw, h.children, h.hands))
                elif h.kind == 2:
                    splits[index] = dict(nodeOffset=h.offset, boards=[])
            if record.parent_index in splits and h.board_count == 3:
                scalar = struct.unpack_from("<f", reader.data, record.extra_offset + 1328)[0] if record.extra_bytes == 1332 else None
                splits[record.parent_index]["boards"].append(dict(nodeOffset=h.offset, rawCodes=list(h.board[:3]),
                                                                 scalarWeightCandidate=scalar,
                                                                 scalarSemantics="unverified"))
        metadata.update(preflopRecords=preflop)
        model = add_candidate_ranges(reconstruct_preflop(metadata), strategy_rows, root_ranges)
        for node in model["nodes"]:
            if node["index"] in strategy_rows:
                node["strategy"] = strategy_rows[node["index"]]
        receipt = dict(schema="riverline-cfr-recovery/1", status="complete-structural-recovery",
                       sourcePath=str(source.resolve()), sourceSha256=source_sha, sourceBytes=len(reader.data),
                       nodes=total, countsByKindAndBoard=counts, strategyStorageStates=statuses,
                       rawU16Values=raw_values, numericCacheBlocks=caches, metadata=reader.metadata,
                       rootRangesRawFloat32=root_ranges, candidateClassOrder=class_order,
                       candidateClassOrderStatus="current-Free-UPI; legacy-disk-order-unverified",
                       rawPayloadAccess="source-backed CfrReader; nodes.jsonl.gz contains exact byte offsets/sizes",
                       strategySemanticsCertified=False, admittedToProduct=False,
                       actionEVStatus="unidentified", nativeSolverInput=False)
    (destination / "preflop-candidates.json").write_text(json.dumps(model, separators=(",", ":")) + "\n", encoding="utf-8")
    (destination / "representative-flops.json").write_text(json.dumps(list(splits.values()), indent=2) + "\n", encoding="utf-8")
    (destination / "manifest.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    # Keep an explicit completion record rather than erase evidence on failure.
    marker.write_text(json.dumps(dict(status="completed", manifest="manifest.json")) + "\n", encoding="utf-8")
    return receipt
