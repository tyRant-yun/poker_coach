"""Fixed chance/plane hypotheses using saved exact runouts; no new solving."""
from collections import defaultdict
import gzip
import json
from pathlib import Path

from .cache_anchor import affine_cf
from .oracle import hand_class


def class_count(label):
    return 6 if len(label) == 2 else 4 if label.endswith("s") else 12


def normalization(weights, board_live, hero):
    """Public chance denominators, independent of ranges or measured values."""
    import numpy as np
    hero_live = board_live[:, hero]
    weighted = np.array(weights) * hero_live
    return float(weighted.sum()), weighted @ board_live


def score(rows, affine):
    import numpy as np
    x = np.array([[r["T"], r["C"], r["S"]] if affine else [r["T"] + r["C"]] for r in rows])
    y = np.array([r["target"] for r in rows])
    train = np.array([r["handClass"] in ("AA", "KK") for r in rows])
    coefficients, _, rank, singular = np.linalg.lstsq(x[train], y[train], rcond=None)
    predicted = x @ coefficients
    records = [dict(**row, prediction=float(p), residual=float(p - row["target"])) for row, p in zip(rows, predicted)]
    held = [r for r in records if r["handClass"] not in ("AA", "KK")]
    return dict(fit="affine-three-parameters" if affine else "physical-a1-b0-common-scale",
                trainClasses=["AA", "KK"], heldoutClasses=sorted({r["handClass"] for r in held}),
                coefficients=coefficients.tolist(), rank=int(rank), singularValues=singular.tolist(),
                maxHeldoutAbsoluteResidual=max(abs(r["residual"]) for r in held),
                heldoutRMS=float(np.sqrt(np.mean([r["residual"] ** 2 for r in held]))), rows=records,
                semanticsCertified=False)


def read_evidence(directory):
    directory = Path(directory)
    with gzip.open(directory / "old-limp-graph.json.gz", "rt", encoding="utf-8") as stream:
        graph = json.load(stream)
    graph["nodes"] = {int(k): v for k, v in graph["nodes"].items()}
    extra = directory / "kernel-v1"
    plans = [json.loads((directory / "anchor-plan.json").read_text(encoding="utf-8")),
             json.loads((extra / "additional-plan.json").read_text(encoding="utf-8"))]
    jobs = [job for plan in plans for job in plan["rows"]]
    if any(plan["sourceSha256"] != graph["sha256"] for plan in plans):
        raise ValueError("job plan and source graph disagree")
    outcomes = {}
    for path in (directory / "flop-equity-raw.jsonl", extra / "additional-equity.jsonl"):
        with path.open(encoding="utf-8") as stream:
            for line in stream:
                value = json.loads(line)
                if value["tag"] in outcomes:
                    raise ValueError("duplicate native enumeration job")
                counts = value["twiceWins"]
                if len(counts) != 1326 or sum(c >= 0 for c in counts) != 1081 or any(not -1 <= c <= 1980 for c in counts):
                    raise ValueError("invalid runout results")
                if value["boardsPerCompatibleVillain"] != 990:
                    raise ValueError("incorrect runout count")
                outcomes[value["tag"]] = counts
    if len(jobs) != len(outcomes) or set(outcomes) != {job["tag"] for job in jobs}:
        raise ValueError("enumeration coverage mismatch")
    return graph, jobs, outcomes


def run(directory, classes, hands, output):
    import numpy as np
    graph, jobs, outcomes = read_evidence(directory)
    output = Path(output)
    cards = [r + s for r in "23456789TJQKA" for s in "cdhs"]
    pairs = [(cards.index(hand[:2]), cards.index(hand[2:])) for hand in hands]
    boards = [[51 - c for c in graph["nodes"][root]["board"]] for root in graph["roots"]]
    live = np.array([[not set(pair).intersection(board) for pair in pairs] for board in boards], dtype=float)
    weight_vectors = {"stored-scalar": [graph["nodes"][root]["weight"] for root in graph["roots"]],
                      "uniform": [1.] * len(boards)}
    root_index = {root: i for i, root in enumerate(graph["roots"])}
    initial = [[graph["preflopReach"]["numerators"][p][classes.index(hand_class(h))] /
                graph["preflopReach"]["denominators"][p] for h in hands] for p in (0, 1)]
    denominators = {}
    for column in {job["column"] for job in jobs}:
        for name, weights in weight_vectors.items():
            denominators[column, name] = normalization(weights, live, column)
    modes = [("current-plane0", 0, False), ("BR-plane0", 0, True), ("BR-plane2", 2, True)]
    totals = defaultdict(lambda: np.zeros(3))
    for job in jobs:
        row_index, column = root_index[job["root"]], job["column"]
        for p in (0, 1):
            opp = [w if ok else 0 for w, ok in zip(initial[1 - p], live[row_index])]
            compatible = [not set(pairs[column]).intersection(pair) for pair in pairs]
            for mode, plane, br in modes:
                base = affine_cf(graph, job["root"], p, column, opp, pairs, outcomes[job["tag"]],
                                 plane_offset=plane, best_response=br)
                for wname, weights in weight_vectors.items():
                    total, per_pair = denominators[column, wname]
                    if total <= 0 or any(v <= 0 and w > 0 and ok for v, w, ok in zip(per_pair, initial[1 - p], compatible)):
                        raise ValueError("zero-support chance denominator; no fallback")
                    pair_opp = [w / z if z > 0 else 0. for w, z in zip(opp, per_pair)]
                    divided = affine_cf(graph, job["root"], p, column, pair_opp, pairs, outcomes[job["tag"]],
                                        plane_offset=plane, best_response=br)
                    for norm, value in (("none", base), ("hero-compatible", np.array(base) / total),
                                        ("private-pair-compatible", divided)):
                        totals[wname, norm, mode, p, hand_class(job["hand"])] += np.array(value) * weights[row_index]
    reports = []
    for wname in weight_vectors:
        for norm in ("none", "hero-compatible", "private-pair-compatible"):
            for mode, plane, br in modes:
                for aggregation in ("sum", "mean"):
                    rows = []
                    for p in (0, 1):
                        for label in ("AA", "KK", "QQ", "AKs", "AKo"):
                            values = totals[wname, norm, mode, p, label] / (class_count(label) if aggregation == "mean" else 1)
                            rows.append(dict(hero=p, handClass=label, T=float(values[0]), C=float(values[1]), S=float(values[2]),
                                             target=graph["preflopCache"]["planes"][p + plane][classes.index(label)]))
                    reports.append(dict(weights=wname, normalization=norm, recursion=mode,
                                        classAggregation=aggregation,
                                        scores=[score(rows, False)] if br else [score(rows, False), score(rows, True)],
                                        caveat="hero-only normalization is asymmetric and is a diagnostic control, not an admitted zero-sum model" if norm == "hero-compatible" else None))
    result = dict(schema="riverline-cfr-chance-hypotheses/1", sourceSha256=graph["sha256"],
                  jobs=len(jobs), actualRunouts=len(jobs) * 1081 * 990,
                  variants=reports, sourceValueSemanticsCertified=False, sourceFrequencyCertified=False,
                  interpretation="fixed hypotheses; trainAA/KK, heldoutQQ/AKs/AKo; no strategy/chance weights modified")
    with output.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, indent=2)
        stream.write("\n")
    return result


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--class-order-log", required=True, type=Path)
    parser.add_argument("--hand-order-log", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    classes = args.class_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[1].split()
    hands = args.hand_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[2].split()
    report = run(args.directory, classes, hands, args.output)
    print(json.dumps(dict(jobs=report["jobs"], variants=len(report["variants"]), semanticsCertified=False)))
