"""Resolve blocker ties by comparing cache columns under board-preserving suit swaps.

Assumption: each consecutive block of four raw codes is one rank, and a fixed
residue mod 4 is one suit. No named hand order or strategy theory is used to fit.
"""
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np

from .recovery import CfrReader
from .hand_trace import raw_pair_for_name


def swapped(pair, a, b):
    return tuple(sorted(c - c % 4 + (b if c % 4 == a else a if c % 4 == b else c % 4) for c in pair))


def infer(mapping, samples, sources):
    anchors = {tuple(c["candidates"][0]): c["column"] for c in mapping if len(c["candidates"]) == 1}
    options = [(c["column"], tuple(pair)) for c in mapping if len(c["candidates"]) > 1 for pair in c["candidates"]]
    cols = np.array([col for col, _ in options])
    swaps = {}
    for suit in (0, 2, 3):
        target = np.array([anchors.get(swapped(pair, 1, suit), -1) for _, pair in options])
        usable = np.flatnonzero(target >= 0)
        swaps[suit] = (usable, target[usable])
    samples = list(samples)
    training_boards = {tuple(sorted(s["boardCodes"])) for g in samples if not g["source"].startswith("HU_Rake/")
                       for s in g["samples"]}
    novel_boards = set()
    counts = np.zeros((3, len(cols)), dtype=np.int64)
    exact = np.zeros_like(counts)
    errors = np.zeros(counts.shape)
    controls = Counter()
    for group in samples:
        entry = sources[group["source"]]
        split = int(group["source"].startswith("HU_Rake/"))
        with CfrReader(entry["source"]) as reader:
            if group["sha256"] != entry["sha256"] or hashlib.sha256(reader.data).hexdigest() != group["sha256"]:
                raise ValueError("sample/source identity mismatch")
            for sample in group["samples"]:
                board = set(sample["boardCodes"])
                key = tuple(sorted(board))
                novel = split == 1 and key not in training_boards and key not in novel_boards
                if novel:
                    novel_boards.add(key)
                if hashlib.sha256(reader.data[sample["nodeOffset"]:sample["cacheOffset"] + 21284]).hexdigest() != sample["recordSha256"]:
                    raise ValueError("cache sample record has changed")
                values = np.frombuffer(reader.data, dtype="<f4", count=5304, offset=sample["cacheOffset"] + 4).reshape(4, 1326).astype(float)
                if not np.isfinite(values).all():
                    raise ValueError("nonfinite cache observation")
                live = ~np.all(values == 0, axis=0)
                scale = np.mean(np.abs(values[:, live]), axis=1)
                if np.any(scale <= 0):
                    raise ValueError("cache plane lacks a positive scale")
                suits = {c % 4 for c in board}
                if 1 in suits:
                    raise ValueError("previously unseen raw suit on board")
                for suit, (indices, targets) in swaps.items():
                    if suit in suits:
                        continue
                    ok = live[cols[indices]]
                    idx, dst = indices[ok], targets[ok]
                    if not np.all(live[dst]):
                        raise ValueError("legal suit swap produced a blocked anchor")
                    delta = np.abs(values[:, cols[idx]] - values[:, dst])
                    match = np.all(delta == 0, axis=0)
                    error = np.mean(delta / scale[:, None], axis=0)
                    for part in ((split, 2) if novel else (split,)):
                        counts[part, idx] += 1
                        exact[part, idx] += match
                        errors[part, idx] += error
                # Visible-visible swaps are an independent check on the symmetry
                # assumption: both ends already have unique blocker fingerprints.
                absent = sorted({0, 2, 3} - suits)
                if len(absent) == 2:
                    for pair, col in anchors.items():
                        dst = anchors[swapped(pair, *absent)]
                        if dst <= col or not live[col]:
                            continue
                        controls["comparisons"] += 1
                        controls["allFourExactlyEqual"] += int(np.array_equal(values[:, col], values[:, dst]))
    rows = []
    for col in sorted(set(cols)):
        idx = np.flatnonzero(cols == col)
        if np.any(counts[:, idx] == 0) or not np.all(counts[:, idx] == counts[:, idx[:1]]):
            raise ValueError("unequal or missing evidence within a blocker group")
        def ranking(split):
            scores = errors[split, idx] / counts[split, idx]
            order = np.argsort(scores, kind="stable")
            best, runner = idx[order[0]], idx[order[1]]
            return dict(pair=options[best][1], meanScaledError=float(scores[order[0]]),
                        runnerUpError=float(scores[order[1]]), unique=bool(scores[order[0]] < scores[order[1]]),
                        exactFourPlaneMatches=int(exact[split, best]), comparisons=int(counts[split, best]))
        rows.append(dict(column=int(col), training=ranking(0), heldout=ranking(1), novelBoardHoldout=ranking(2)))
    confirmed = [r for r in rows if r["training"]["unique"] and r["heldout"]["unique"]
                 and r["training"]["pair"] == r["heldout"]["pair"]]
    return dict(schema="riverline-cfr-suit-identity/1", anchorColumns=len(anchors), unresolvedInputColumns=len(rows),
                uniqueSameWinnerBothSplits=len(confirmed), distinctConfirmedPairs=len({r["training"]["pair"] for r in confirmed}),
                novelBoardsTested=len(novel_boards),
                novelBoardUniqueAgreements=sum(r["novelBoardHoldout"]["unique"]
                                              and r["novelBoardHoldout"]["pair"] == r["training"]["pair"] for r in confirmed),
                visibleSwapControl=controls, rows=rows, assumption="rank=code//4; suit=code%4; cache symmetry on absent suits",
                standardCardNamesCertified=False, preflop169OrderCertified=False)


def column_view(mapping, report, names):
    learned = {r["column"]: r for r in report["rows"]}
    if len(names) != 1326 or len(mapping) != 1326:
        raise ValueError("complete hand order and mapping required")
    result = []
    for i, (entry, name) in enumerate(zip(mapping, names)):
        if entry["column"] != i:
            raise ValueError("blocker mapping column mismatch")
        candidates = entry["candidates"]
        evidence = "blocker-unique"
        pair = candidates[0] if len(candidates) == 1 else None
        if pair is None:
            evidence = "unresolved"
            a, b = learned[i]["training"], learned[i]["heldout"]
            novel = learned[i]["novelBoardHoldout"]
            if (a["unique"] and b["unique"] and novel["unique"] and a["pair"] == b["pair"] == novel["pair"]
                    and list(a["pair"]) in candidates):
                pair, evidence = list(a["pair"]), "blocker-and-suit-similarity"
        result.append(dict(column=i, rawPair=pair, evidence=evidence, upiName=name,
                           agreesWithUPI=bool(pair and raw_pair_for_name(name) == pair)))
    resolved = [tuple(r["rawPair"]) for r in result if r["rawPair"] is not None]
    if len(set(resolved)) != len(resolved):
        raise ValueError("competing columns for identical raw pair; lookup unavailable")
    return result


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("identity_directory", type=Path)
    parser.add_argument("--hand-order-log", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    sources = {s["identity"]: s for s in json.loads(args.receipt.read_text(encoding="utf-8"))["files"]}
    directory = args.identity_directory
    identity = json.loads((directory / "private-card-map.json").read_text(encoding="utf-8"))
    if identity["status"] != "consistent-partial-code-pair-identification":
        raise ValueError("blocker anchors failed their independent gate")
    mapping = identity["mapping"]["columns"]
    with gzip.open(directory / "blocker-samples.jsonl.gz", "rt", encoding="utf-8") as stream:
        groups = list(map(json.loads, stream))
    if len(groups) != len(sources) or {g["source"] for g in groups} != set(sources):
        raise ValueError("sample coverage differs from source receipt")
    report = infer(mapping, groups, sources)
    report["sourceHashes"] = {k: v["sha256"] for k, v in sources.items()}
    names = args.hand_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[2].split()
    report["columns"] = column_view(mapping, report, names)
    report["postLearningUPIMatches"] = sum(r["agreesWithUPI"] for r in report["columns"])
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, indent=2)
        stream.write("\n")
    print(json.dumps({k: v for k, v in report.items() if k not in ("rows", "columns", "sourceHashes")}))
