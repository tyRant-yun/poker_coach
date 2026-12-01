"""Bounded numeric hypotheses; outputs raw facts, never usable strategy/EV.

NumPy is optional and required only for this research command.
"""
from __future__ import annotations

from collections import Counter
import hashlib
import math
import mmap
from pathlib import Path
import struct

from .legacy import iter_records, root_metadata


def terminal_hypotheses(contributions, raw_floats, action, board_count, tolerance=1e-4):
    """Compare algebraic candidates. These are NOT an EV/payoff decoder."""
    oop, ip, dead = contributions
    if dead:
        raise ValueError("terminal hypotheses only cover zero dead contributions")
    deductions = [ip - raw_floats[0], oop - raw_floats[1], oop - raw_floats[2]]
    candidates = {}
    for label, rate in (("zero", 0), ("4.3pct_cap2.2", .043), ("4.33pct_cap2.2", .0433)):
        deduction = 0 if action == "fold" and board_count == 0 else min(2.2, 2 * min(oop, ip) * rate)
        error = max(abs(value - deduction) for value in deductions)
        candidates[label] = dict(matches=math.isfinite(error) and error <= tolerance,
                                 maxAbsoluteError=error, candidateDeduction=deduction)
    return dict(observedDeductions=deductions, candidates=candidates)


def probe_file(path: Path, hand_order: list[str]) -> dict:
    import numpy as np

    names = [r + s for r in "23456789TJQKA" for s in "cdhs"]
    if (len(hand_order) != 1326 or len(set(hand_order)) != 1326 or
            len({frozenset((h[:2], h[2:])) for h in hand_order}) != 1326 or
            any(len(h) != 4 or h[:2] not in names or h[2:] not in names or h[:2] == h[2:] for h in hand_order)):
        raise ValueError("expected complete 1326-combo UPI hand order")
    ids = {card: index for index, card in enumerate(names)}
    hand_ids = np.array([[ids[h[:2]], ids[h[2:]]] for h in hand_order])
    counts = Counter()
    first_overflow = first_blocked = first_cache_bound = first_terminal_bound = None
    max_excess = 0
    cache_extrema = [[math.inf, -math.inf] for _ in range(4)]
    terminal_extrema = [[math.inf, -math.inf] for _ in range(3)]
    terminal_candidates = {label: dict(tested=0, mismatches=0, maxAbsoluteError=0, firstMismatch=None)
                           for label in ("zero", "4.3pct_cap2.2", "4.33pct_cap2.2")}
    scalar_sets = {}
    preflop_splits = set()
    with path.open("rb") as source, mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as data:
        metadata = root_metadata(data)
        digest = hashlib.sha256(data).hexdigest()
        for index, record in enumerate(iter_records(data)):
            h = record.header
            counts["records"] += 1
            if h.kind == 2 and h.board_count == 0:
                preflop_splits.add(index)
                scalar_sets[index] = []
            if h.kind in (0, 1) and h.board_count == 3 and record.strategy_bytes:
                counts["flopDecisionBlocks"] += 1
                raw = np.frombuffer(data[record.strategy_offset:record.strategy_offset + record.strategy_bytes], dtype="<u2")
                values = raw.reshape(h.children - 1, 1326)
                reversed_dead = np.any(np.isin(51 - hand_ids, h.board[:3]), axis=1)
                natural_dead = np.any(np.isin(hand_ids, h.board[:3]), axis=1)
                counts["reversedCardBlockedPositions"] += int(values[:, reversed_dead].size)
                counts["reversedCardBlockedNonzero"] += int(np.count_nonzero(values[:, reversed_dead]))
                counts["naturalCardBlockedNonzero"] += int(np.count_nonzero(values[:, natural_dead]))
                hand_major = raw.reshape(1326, h.children - 1).T
                counts["handMajorReversedCardBlockedNonzero"] += int(np.count_nonzero(hand_major[:, reversed_dead]))
                sums = values.astype(np.uint32).sum(axis=0)
                for denominator in (65535, 65536):
                    counts[f"actionMajorSumAbove{denominator}"] += int(np.count_nonzero(sums > denominator))
                    counts[f"actionMajorValidComboSumAbove{denominator}"] += int(np.count_nonzero((sums > denominator) & ~reversed_dead))
                counts["handMajorSumAbove65535"] += int(np.count_nonzero(hand_major.astype(np.uint32).sum(axis=0) > 65535))
                max_excess = max(max_excess, int(sums.max()) - 65535)
                candidates = np.flatnonzero((sums > 65535) & ~reversed_dead)
                if first_overflow is None and len(candidates):
                    combo = int(candidates[0])
                    first_overflow = dict(nodeOffset=h.offset, strategyOffset=record.strategy_offset,
                                          boardCodes=list(h.board[:3]), boardCandidate=[names[51 - c] for c in h.board[:3]],
                                          children=h.children, comboColumn=combo, handOrderCandidate=hand_order[combo],
                                          rawStoredValues=[int(v) for v in values[:, combo]], rawSum=int(sums[combo]),
                                          excess65535=int(sums[combo]) - 65535, validUnderCandidateBoard=True,
                                          nodeRecordBytes=record.end - h.offset,
                                          recordSha256=hashlib.sha256(data[h.offset:record.end]).hexdigest())
                if first_blocked is None and np.count_nonzero(values[:, reversed_dead]):
                    action, combo = np.argwhere((values != 0) & reversed_dead[None, :])[0]
                    first_blocked = dict(nodeOffset=h.offset, boardCodes=list(h.board[:3]),
                                         comboColumn=int(combo), handOrderCandidate=hand_order[int(combo)],
                                         storedAction=int(action), rawValue=int(values[action, combo]))
            if record.parent_index in preflop_splits and record.extra_bytes == 1332:
                scalar = struct.unpack_from("<f", data, record.extra_offset + 1328)[0]
                scalar_sets[record.parent_index].append((tuple(h.board[:3]), scalar))
            if record.cache_bytes:
                counts["cacheBlocks"] += 1
                offset = record.cache_offset + 4
                planes = np.frombuffer(data[offset:offset + 21216], dtype="<f4").reshape(4, 1326)
                counts["cacheNonfinite"] += int(np.count_nonzero(~np.isfinite(planes)))
                scaled = planes * metadata["rootFooterFloatUnidentified"]
                counts["cacheRawAbsAboveSourceStack"] += int(np.count_nonzero(np.abs(planes) > metadata["effectiveStackSourceChips"]))
                counts["cacheFooterScaledAbsAboveSourceStack"] += int(np.count_nonzero(np.abs(scaled) > metadata["effectiveStackSourceChips"]))
                for i, plane in enumerate(planes):
                    cache_extrema[i][0] = min(cache_extrema[i][0], float(plane.min()))
                    cache_extrema[i][1] = max(cache_extrema[i][1], float(plane.max()))
                if first_cache_bound is None and np.any(np.abs(planes) > metadata["effectiveStackSourceChips"]):
                    plane, combo = np.argwhere(np.abs(planes) > metadata["effectiveStackSourceChips"])[0]
                    first_cache_bound = dict(nodeOffset=h.offset, floatOffset=offset + (int(plane) * 1326 + int(combo)) * 4,
                                             plane=int(plane), column=int(combo), value=float(planes[plane, combo]),
                                             sourceStack=metadata["effectiveStackSourceChips"])
            if h.kind == 3 and record.extra_bytes:
                values = struct.unpack_from("<3f", data, record.extra_offset)
                counts["terminalExtraBlocks"] += 1
                if h.contributions[2] == 0:
                    hypotheses = terminal_hypotheses(h.contributions, values, record.action, h.board_count)
                    for label, candidate in hypotheses["candidates"].items():
                        aggregate = terminal_candidates[label]
                        aggregate["tested"] += 1
                        aggregate["maxAbsoluteError"] = max(aggregate["maxAbsoluteError"], candidate["maxAbsoluteError"])
                        if not candidate["matches"]:
                            aggregate["mismatches"] += 1
                            if aggregate["firstMismatch"] is None:
                                aggregate["firstMismatch"] = dict(nodeOffset=h.offset, contributions=list(h.contributions),
                                                                  rawFloats=list(values), action=record.action,
                                                                  boardCount=h.board_count, **hypotheses)
                for i, value in enumerate(values):
                    if not math.isfinite(value):
                        counts["terminalExtraNonfinite"] += 1
                        continue
                    terminal_extrema[i][0] = min(terminal_extrema[i][0], value)
                    terminal_extrema[i][1] = max(terminal_extrema[i][1], value)
                if first_terminal_bound is None and any(abs(v) > metadata["effectiveStackSourceChips"] for v in values):
                    first_terminal_bound = dict(nodeOffset=h.offset, contributions=list(h.contributions), rawFloats=list(values))
    scalar_rows = [dict(splitIndex=k, count=len(v), scalarSum=sum(x[1] for x in v),
                        uniqueBoards=len(set(x[0] for x in v))) for k, v in scalar_sets.items()]
    groups = list(scalar_sets.values())
    reciprocal = 1 / metadata["rootFooterFloatUnidentified"] if metadata["rootFooterFloatUnidentified"] else None
    for extrema in cache_extrema + terminal_extrema:
        extrema[:] = [value if math.isfinite(value) else None for value in extrema]
    return dict(sourcePath=str(path.resolve()), sourceSha256=digest, counts=dict(counts),
                maxActionMajorExcess65535=max_excess, firstValidComboOverflow=first_overflow,
                firstBlockedNonzero=first_blocked, cachePlaneRawMinMax=cache_extrema,
                firstRawCacheExceedingStack=first_cache_bound,
                terminalExtraRawMinMax=terminal_extrema, firstTerminalExtraExceedingStack=first_terminal_bound,
                terminalAlgebraicHypotheses=terminal_candidates,
                representativeFlops=scalar_rows,
                representativeListsAndScalarsIdenticalAcrossExits=all(g == groups[0] for g in groups) if groups else None,
                rootFooterFloatUnidentified=metadata["rootFooterFloatUnidentified"],
                rootFooterReciprocalCandidate=reciprocal,
                strategySemanticsCertified=False, actionEVStatus="unidentified",
                interpretation="Hypothesis failures are evidence against that hypothesis, not proof of file corruption or a replacement codec.")
