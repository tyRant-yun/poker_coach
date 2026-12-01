"""Infer private-card code pairs from cache blocker fingerprints alone.

No UPI order, poker-strength ranking, or strategy optimality enters learning.
Standard card names and the preflop169 mapping remain separate hypotheses.
"""
from collections import Counter, defaultdict
import hashlib
from itertools import combinations
import math
from pathlib import Path
import struct

from .recovery import CfrReader


def sample_mask(sample, columns):
    value = int(sample["zeroMaskHex"], 16)
    if value < 0 or value >> columns:
        raise ValueError("zero mask outside column domain")
    return value


def infer_pairs(samples, cards=52):
    pairs = list(combinations(range(cards), 2))
    observed = [0] * len(pairs)
    expected = defaultdict(list)
    for k, sample in enumerate(samples):
        board = set(sample["boardCodes"])
        if not board or len(board) != len(sample["boardCodes"]) or not board <= set(range(cards)):
            raise ValueError("invalid fingerprint board")
        mask = sample_mask(sample, len(pairs))
        for i in range(len(pairs)):
            if mask >> i & 1:
                observed[i] |= 1 << k
    for pair in pairs:
        signature = sum(1 << k for k, sample in enumerate(samples) if set(pair).intersection(sample["boardCodes"]))
        expected[signature].append(list(pair))
    columns = [dict(column=i, candidates=expected.get(signature, []),
                    status="unique-code-pair" if len(expected.get(signature, [])) == 1
                    else "ambiguous-code-pair" if expected.get(signature) else "no-consistent-code-pair")
               for i, signature in enumerate(observed)]
    actual_counts = Counter(observed)
    conflicts = [dict(observedColumns=actual_counts[sig], possiblePairs=len(expected.get(sig, [])))
                 for sig in actual_counts.keys() | expected.keys()
                 if actual_counts[sig] != len(expected.get(sig, []))]
    return dict(columns=columns, uniquelyIdentified=sum(len(c["candidates"]) == 1 for c in columns),
                ambiguous=sum(len(c["candidates"]) > 1 for c in columns),
                inconsistent=sum(not c["candidates"] for c in columns), bijectionConflicts=conflicts,
                candidateGroupSizes=dict(Counter(len(c["candidates"]) for c in columns)))


def validate_pairs(mapping, samples):
    strong = ambiguous = mismatch = inconsistent = 0
    first_mismatch = None
    for sample in samples:
        board = set(sample["boardCodes"])
        mask = sample_mask(sample, len(mapping["columns"]))
        for column in mapping["columns"]:
            i = column["column"]
            predicted = {bool(board.intersection(pair)) for pair in column["candidates"]}
            actual = bool(mask >> i & 1)
            if not predicted:
                inconsistent += 1
            elif actual not in predicted:
                mismatch += 1
                if first_mismatch is None:
                    first_mismatch = dict(source=sample.get("source"), offset=sample.get("nodeOffset"),
                                          boardCodes=sample["boardCodes"], column=i, actualZero=actual,
                                          candidates=column["candidates"])
            elif len(predicted) == 1:
                strong += 1
            else:
                ambiguous += 1
    return dict(samples=len(samples), determinatePredictionsMatched=strong,
                predictionsStillAmbiguous=ambiguous, mismatches=mismatch,
                columnsWithoutCandidates=inconsistent, firstMismatch=first_mismatch)


def record_info(record, index):
    h = record.header
    return dict(index=index, nodeOffset=h.offset, kind=h.kind, boardCodes=list(h.board[:h.board_count]),
                contributions=list(h.contributions), children=h.children, hands=h.hands,
                parentIndex=record.parent_index, childIndex=record.child_index, action=record.action,
                strategyOffset=record.strategy_offset, strategyBytes=record.strategy_bytes)


def collect_source(entry):
    """Fixed first preflop split subtree, first cache for each distinct board."""
    first_split = None
    nodes, children, first_samples = {}, defaultdict(list), {}
    repeated = conflicts = 0
    plane_disagreements = zero_count_mismatches = checked_caches = 0
    with CfrReader(entry["source"]) as reader:
        if hashlib.sha256(reader.data).hexdigest() != entry["sha256"]:
            raise ValueError("original source identity mismatch: " + entry["identity"])
        for index, record in enumerate(reader.records()):
            h = record.header
            if first_split is not None and h.board_count == 0:
                break
            if h.board_count <= 3:
                nodes[index] = record_info(record, index)
                if record.parent_index is not None:
                    children[record.parent_index].append(nodes[index])
            if first_split is None and h.kind == 2 and h.board_count == 0:
                first_split = index
                continue
            if first_split is None or h.kind != 2 or h.board_count != 3 or not record.cache_bytes:
                continue
            values = struct.unpack_from("<5304f", reader.data, record.cache_offset + 4)
            if any(not math.isfinite(v) for v in values):
                raise ValueError("nonfinite blocker sample")
            masks = [sum(1 << i for i in range(1326) if values[p * 1326 + i] == 0) for p in range(4)]
            zeros = masks[0] & masks[1] & masks[2] & masks[3]
            checked_caches += 1
            plane_disagreements += not all(mask == masks[0] for mask in masks)
            zero_count_mismatches += zeros.bit_count() != 150
            board = tuple(sorted(h.board[:3]))
            if board in first_samples:
                repeated += 1
                conflicts += zeros != int(first_samples[board]["zeroMaskHex"], 16)
                continue
            sample = dict(source=entry["identity"], sourceSha256=entry["sha256"], nodeOffset=h.offset,
                          cacheOffset=record.cache_offset, nodeIndex=index, boardCodes=list(board),
                          zeroMaskHex=hex(zeros), observedZeros=zeros.bit_count(), expectedBlockedColumns=150,
                          allFourZeroMasksEqual=all(mask == masks[0] for mask in masks),
                          recordSha256=hashlib.sha256(reader.data[h.offset:record.end]).hexdigest())
            first_samples[board] = sample
        if first_split is None or not first_samples:
            raise ValueError("source lacks the selected fingerprint subtree")
        for sample in first_samples.values():
            chain = []
            node = nodes[sample["nodeIndex"]]
            while node["index"] != first_split:
                item = dict(node)
                item["actionMenu"] = [dict(childIndex=c["childIndex"], action=c["action"],
                                           contributions=c["contributions"], nodeOffset=c["nodeOffset"])
                                      for c in children[node["index"]]]
                chain.append(item)
                node = nodes[node["parentIndex"]]
            sample["flopPath"] = list(reversed(chain))
        prefix = []
        node = nodes[first_split]
        while node["kind"] != 4:
            prefix.append(node)
            node = nodes[node["parentIndex"]]
    return dict(source=entry["identity"], sha256=entry["sha256"], samples=list(first_samples.values()),
                preflopPrefix=list(reversed(prefix)),
                repeatedCacheBoardsChecked=repeated, repeatedZeroMaskConflicts=conflicts,
                allCacheNodesChecked=checked_caches, allCachePlaneMaskDisagreements=plane_disagreements,
                allCacheIntersectionZeroCountMismatches=zero_count_mismatches,
                scope="strict sequential prefix through first preflop-to-flop subtree, not a new complete-file traversal")


def learn_identity(collected):
    training = [s for source in collected if not source["source"].startswith("HU_Rake/") for s in source["samples"]]
    heldout = [s for source in collected if source["source"].startswith("HU_Rake/") for s in source["samples"]]
    anomalies = [dict(source=s["source"], offset=s["nodeOffset"], observedZeros=s["observedZeros"],
                      allFourZeroMasksEqual=s["allFourZeroMasksEqual"])
                 for s in [*training, *heldout] if s["observedZeros"] != 150 or not s["allFourZeroMasksEqual"]]
    unique = {}
    duplicates = []
    for sample in training:
        board = tuple(sample["boardCodes"])
        if board in unique and unique[board]["zeroMaskHex"] != sample["zeroMaskHex"]:
            duplicates.append(dict(boardCodes=list(board), sources=[unique[board]["source"], sample["source"]]))
        else:
            unique[board] = sample
    mapping = infer_pairs(list(unique.values()))
    holdout = validate_pairs(mapping, heldout)
    conflicts = sum(source["repeatedZeroMaskConflicts"] for source in collected)
    all_plane_disagreements = sum(source["allCachePlaneMaskDisagreements"] for source in collected)
    all_zero_count_mismatches = sum(source["allCacheIntersectionZeroCountMismatches"] for source in collected)
    passed = not (anomalies or duplicates or conflicts or mapping["inconsistent"] or mapping["bijectionConflicts"]
                  or holdout["mismatches"] or holdout["columnsWithoutCandidates"]
                  or all_plane_disagreements or all_zero_count_mismatches)
    seen = sorted({card for sample in training for card in sample["boardCodes"]})
    heldout_boards = {tuple(sample["boardCodes"]) for sample in heldout}
    return dict(schema="riverline-private-card-fingerprint/1",
                status="consistent-partial-code-pair-identification" if passed else "fingerprint-hypothesis-failed",
                trainingFiles=sum(not s["source"].startswith("HU_Rake/") for s in collected),
                heldoutFiles=sum(s["source"].startswith("HU_Rake/") for s in collected),
                trainingSamples=len(training), uniqueTrainingBoards=len(unique), trainingRawCardsSeen=seen,
                uniqueHeldoutBoards=len(heldout_boards), heldoutNewBoards=len(heldout_boards - unique.keys()),
                heldoutBoardsAlsoInTraining=len(heldout_boards & unique.keys()),
                trainingRawCardsNeverPublic=sorted(set(range(52)) - set(seen)),
                heldout=holdout, zeroPatternAnomalies=anomalies, crossSourceBoardConflicts=duplicates,
                repeatedZeroMaskConflicts=conflicts, mapping=mapping,
                allCacheNodesChecked=sum(source["allCacheNodesChecked"] for source in collected),
                allCachePlaneMaskDisagreements=sum(source["allCachePlaneMaskDisagreements"] for source in collected),
                allCacheIntersectionZeroCountMismatches=sum(source["allCacheIntersectionZeroCountMismatches"] for source in collected),
                standardCardNamesCertified=False, preflop169OrderCertified=False,
                sourceFrequencyCertified=False, admittedToProduct=False,
                interpretation="identity under the tested exact blocker-zero hypothesis; ambiguous pairs remain unassigned")
