"""Cash-flow affine reconstruction experiment, without policy optimality fits.

Leaf cache units remain unknown. Every reconstructed value is T+a*C+b*S,
where T is physical terminal cash flow, C the stored cache contribution, and
S the coefficient of opposite player shifts. Cross-street equations test the
unknown affine map; they do not certify it merely by producing a fit.
"""
import hashlib
import struct

from .exact_equity import exact_reach
from .legacy import summarize
from .postflop_balance import raw_policy
from .reconstruct import reconstruct_preflop
from .recovery import CfrReader


def extract_graph(entry):
    with CfrReader(entry["source"]) as reader:
        if hashlib.sha256(reader.data).hexdigest() != entry["sha256"]:
            raise ValueError("source identity mismatch")
        if any(v != 1 for row in reader.root_ranges() for v in row):
            raise ValueError("nonuniform initial source range")
        model = reconstruct_preflop(summarize(reader.data))
        for n in model["nodes"]:
            if n["kind"] in (0, 1):
                count = n["strategyBytes"] // 2
                flat = struct.unpack_from(f"<{count}H", reader.data, n["strategyOffset"])
                n["strategy"] = dict(rawU16=[list(flat[i:i + 169]) for i in range(0, count, 169)])
        reach = exact_reach(model)
        first, nodes, roots = None, {}, []
        for index, record in enumerate(reader.records()):
            h = record.header
            if first is not None and h.board_count == 0:
                break
            if first is None and h.kind == 2 and h.board_count == 0:
                first = index
                pref_cache = reader.raw_cache(record)
                pref_reach = reach[index]
                continue
            if first is None or h.board_count != 3:
                continue
            node = dict(index=index, offset=h.offset, kind=h.kind, parent=record.parent_index,
                        childIndex=record.child_index, action=record.action,
                        contributions=list(h.contributions), board=list(h.board[:3]), children=[])
            if record.parent_index == first:
                roots.append(index)
                if record.extra_bytes != 1332:
                    raise ValueError("representative-flop weight storage unavailable")
                node["weight"] = struct.unpack_from("<f", reader.data, record.extra_offset + 1328)[0]
            elif record.parent_index in nodes:
                nodes[record.parent_index]["children"].append(index)
            if h.kind in (0, 1):
                node["policyNumerators"] = raw_policy(reader, dict(hands=h.hands, children=h.children,
                                                                  strategyOffset=record.strategy_offset))
            elif h.kind == 2:
                node["cache"] = reader.raw_cache(record)
            nodes[index] = node
        return dict(source=entry["identity"], sha256=entry["sha256"], stack=reader.metadata["effectiveStackSourceChips"],
                    bigBlind=reader.metadata["bigBlindSourceChips"], rootFooterFloat=reader.metadata["rootFooterFloatUnidentified"],
                    roots=roots, nodes=nodes, preflopCache=pref_cache, preflopReach=pref_reach,
                    scope="first preflop split; current class/combo interpretation; explicit zero rake")


def affine_cf(graph, root, hero, column, opponent, pairs, twice_wins, *, plane_offset=0, best_response=False):
    """Unnormalized opponent CF value; hero path probabilities multiply once."""
    nodes = graph["nodes"]
    if isinstance(next(iter(nodes)), str):
        nodes = {int(k): v for k, v in nodes.items()}
    hero_cards = set(pairs[column])
    compatible = [not hero_cards.intersection(pair) for pair in pairs]
    def visit(index, weights):
        n = nodes[index]
        mass = sum(w for w, live in zip(weights, compatible) if live)
        if not mass:
            return (0., 0., 0.)
        if n["kind"] == 2:
            if n.get("cache") is None:
                raise ValueError("missing cache at cutoff")
            return (0., mass * n["cache"]["planes"][hero + plane_offset][column], mass * (1 if hero == 0 else -1))
        if n["kind"] == 3:
            if n["action"] == "fold":
                folder = nodes[n["parent"]]["kind"]
                payoff = -n["contributions"][hero] if folder == hero else n["contributions"][1 - hero]
                return mass * payoff, 0., 0.
            if n["action"] != "call" or n["contributions"][:2] != [graph["stack"], graph["stack"]]:
                raise ValueError("unidentified terminal payoff")
            total = 0.
            for j, (w, live) in enumerate(zip(weights, compatible)):
                if not w or not live:
                    continue
                if twice_wins[j] < 0:
                    raise ValueError("all-in outcome missing on positive compatible range")
                total += w * graph["stack"] * (twice_wins[j] / 990 - 1)
            return total, 0., 0.
        actor = n["kind"]
        result = [0., 0., 0.]
        if actor == hero and best_response:
            # Fixed test a=1,b=0. This does not fit units or assert that the
            # source planes themselves are BR values.
            alternatives = [visit(child, weights) for child in n["children"]]
            return max(alternatives, key=lambda value: value[0] + value[1])
        for child in n["children"]:
            action = nodes[child]["childIndex"]
            policy = n["policyNumerators"][action]
            if actor == hero:
                factor = policy[column] / 65535
                value = visit(child, weights) if factor else (0., 0., 0.)
            else:
                factor = 1.
                value = visit(child, [w * p / 65535 for w, p in zip(weights, policy)])
            for k in range(3):
                result[k] += factor * value[k]
        return tuple(result)
    return visit(root, opponent)


def fit_coefficients(rows):
    import numpy as np
    x = np.array([[r["T"], r["C"], r["S"]] for r in rows])
    y = np.array([r["storedPrefix"] for r in rows])
    train = np.array([r["handClass"] != "QQ" for r in rows])
    q, _, rank, singular = np.linalg.lstsq(x, y, rcond=None)
    trained = np.linalg.lstsq(x[train], y[train], rcond=None)[0]
    for row, pred, held in zip(rows, x @ q, x @ trained):
        row.update(fittedPrefix=float(pred), trainAAKKPrediction=float(held),
                   residual=float(pred - row["storedPrefix"]), trainAAKKResidual=float(held - row["storedPrefix"]))
    return dict(model="storedPrefix = k*(T+a*C+b*S)", coefficients=q.tolist(),
                k=float(q[0]), a=float(q[1] / q[0]) if q[0] else None,
                b=float(q[2] / q[0]) if q[0] else None, trainAAKKCoefficients=trained.tolist(),
                holdoutClass="QQ", rank=int(rank), singularValues=singular.tolist(), rows=rows,
                status="unverified-affine-cache-hypothesis", valueSemanticsCertified=False,
                interpretation="a fitted map is diagnostic only; chance normalization and cache/strategy versions remain hypotheses")


def analyze(graph, plan, outcomes, classes, hands):
    import numpy as np
    from .oracle import hand_class
    cards = [r + s for r in "23456789TJQKA" for s in "cdhs"]
    pairs = [(cards.index(h[:2]), cards.index(h[2:])) for h in hands]
    graph["nodes"] = {int(k): v for k, v in graph["nodes"].items()}
    initial = []
    for player in (0, 1):
        nums = graph["preflopReach"]["numerators"][player]
        den = graph["preflopReach"]["denominators"][player]
        initial.append([nums[classes.index(hand_class(h))] / den for h in hands])
    totals = {(p, c): np.zeros(3) for p in (0, 1) for c in plan["classes"]}
    if set(outcomes) != {job["tag"] for job in plan["rows"]}:
        raise ValueError("enumeration job coverage mismatch")
    for job in plan["rows"]:
        root = job["root"]
        actual = outcomes[job["tag"]]
        counts = actual["twiceWins"]
        if len(counts) != 1326 or sum(v >= 0 for v in counts) != 1081 or any(not -1 <= v <= 1980 for v in counts):
            raise ValueError("invalid flop enumeration coverage/counts")
        if actual["boardsPerCompatibleVillain"] != 990:
            raise ValueError("incorrect runout count")
        live = [not set(pair).intersection(job["board"]) for pair in pairs]
        for player in (0, 1):
            opponent = [w if ok else 0 for w, ok in zip(initial[1 - player], live)]
            coefficient = affine_cf(graph, root, player, job["column"], opponent, pairs, counts)
            totals[player, hand_class(job["hand"]) ] += np.array(coefficient) * graph["nodes"][root]["weight"]
    rows = [dict(hero=p, handClass=c, T=float(v[0]), C=float(v[1]), S=float(v[2]),
                 storedPrefix=graph["preflopCache"]["planes"][p][classes.index(c)]) for (p, c), v in totals.items()]
    result = fit_coefficients(rows)
    result.update(source=graph["source"], sourceSha256=graph["sha256"],
                  rootFooterFloat=graph["rootFooterFloat"],
                  flopWeightSum=sum(graph["nodes"][i]["weight"] for i in graph["roots"]),
                  enumeratedJobs=len(plan["rows"]), runouts=len(plan["rows"]) * 1081 * 990)
    return result


def main():
    import argparse
    import gzip
    import json
    from pathlib import Path
    parser = argparse.ArgumentParser(description="Re-analyze saved exact enumeration without rerunning it")
    parser.add_argument("directory", type=Path)
    parser.add_argument("--class-order-log", type=Path, required=True)
    parser.add_argument("--hand-order-log", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    with gzip.open(args.directory / "old-limp-graph.json.gz", "rt", encoding="utf-8") as stream:
        graph = json.load(stream)
    plan = json.loads((args.directory / "anchor-plan.json").read_text(encoding="utf-8"))
    outcomes = {}
    with (args.directory / "flop-equity-raw.jsonl").open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["tag"] in outcomes:
                raise ValueError("duplicate enumeration job")
            outcomes[row["tag"]] = row
    classes = args.class_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[1].split()
    hands = args.hand_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[2].split()
    result = analyze(graph, plan, outcomes, classes, hands)
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, indent=2)
        stream.write("\n")
    print(json.dumps({k: result[k] for k in ("status", "enumeratedJobs", "runouts", "k", "a", "b")}))


if __name__ == "__main__":
    main()
