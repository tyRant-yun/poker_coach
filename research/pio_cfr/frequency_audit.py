"""Finite codec hypotheses and conservative terminal quantization diagnostics.

Ranking is not a source-policy certificate. All payoffs are conditioned on the
declared no-rake model and class/action interpretation. Node gaps are never
added and labelled whole-hand exploitability.
"""
from fractions import Fraction
import gzip
import hashlib
import json
import math
from pathlib import Path
import struct

from .edge_dataset import edge_values
from .exact_equity import exact_reach, rational
from .legacy import read_header, record_payload, summarize
from .reconstruct import reconstruct_preflop
from .recovery import CfrReader

ROOT_DEALS = 1326 * 1225  # Ordered, disjoint private-combo pairs.


def class_orders(current):
    """Fixed plausible conventions, not a fitted permutation search."""
    ranks = "AKQJT98765432"
    result = {"current-UPI": list(current),
              "current-UPI-so-flipped": [c if len(c) == 2 else c[:2] + ("s" if c[-1] == "o" else "o") for c in current]}
    for axis, sequence in (("descending", ranks), ("ascending", ranks[::-1])):
        for suits in ("so", "os"):
            order = []
            for k, low in enumerate(sequence):
                for other in sequence[:k]:
                    high, small = sorted((other, low), key=ranks.index)
                    order.extend(high + small + suit for suit in suits)
                order.append(low + low)
            result[f"shell-{axis}-{suits}"] = order
        for upper in ("s", "o"):
            order = []
            for i, first in enumerate(sequence):
                for j, second in enumerate(sequence):
                    if i == j:
                        order.append(first + second)
                    else:
                        high, low = sorted((first, second), key=ranks.index)
                        order.append(high + low + (upper if i < j else ("s" if upper == "o" else "o")))
            result[f"grid-{axis}-upper-{upper}"] = order
    if any(len(order) != 169 or set(order) != set(current) for order in result.values()):
        raise ValueError("invalid class-order catalogue")
    return result


def hypothesis_catalogue(current):
    base = dict(layout="action-major", endian="little", encoding="unsigned16",
                denominator=65535, residual="last", reverseStored=False, reverseActions=False)
    variants = [("baseline", {}), ("denominator-65536", dict(denominator=65536)),
                ("hand-major", dict(layout="hand-major")), ("big-endian", dict(endian="big")),
                ("ieee-half", dict(encoding="ieee-half")),
                ("residual-first", dict(residual="first")),
                ("residual-before-last", dict(residual="before-last")),
                ("reverse-stored", dict(reverseStored=True)),
                ("reverse-actions", dict(reverseActions=True))]
    result = [dict(id=name, classOrder="current-UPI", **(base | changes)) for name, changes in variants]
    result.extend(dict(id="order:" + name, classOrder=name, **base)
                  for name in class_orders(current) if name != "current-UPI")
    return result


def decode_strategy(raw, children, spec, hands=169):
    """Exact point interpretation; invalid values are rejected, never repaired."""
    if len(raw) != children - 1 or any(len(row) != hands for row in raw):
        raise ValueError("strategy dimensions")
    flat = [v for row in raw for v in row]
    if any(type(v) is not int or not 0 <= v <= 65535 for v in flat):
        raise ValueError("raw unsigned16 values required")
    if spec["endian"] == "big":
        flat = [((v & 255) << 8) | (v >> 8) for v in flat]
    denominator = spec["denominator"]
    if spec["encoding"] == "ieee-half":
        decoded = [struct.unpack("<e", struct.pack("<H", v))[0] for v in flat]
        if any(not math.isfinite(v) or not 0 <= v <= 1 for v in decoded):
            raise ValueError("half-float value outside probability domain")
        denominator = 1 << 24
        flat = [int(v * denominator) for v in decoded]
    if spec["layout"] == "hand-major":
        stored = [[flat[h * (children - 1) + a] for h in range(hands)] for a in range(children - 1)]
    else:
        stored = [flat[a * hands:(a + 1) * hands] for a in range(children - 1)]
    if spec["reverseStored"]:
        stored.reverse()
    residual = [denominator - sum(row[h] for row in stored) for h in range(hands)]
    if any(v < 0 or v > denominator for row in [*stored, residual] for v in row):
        raise ValueError("point probabilities outside simplex")
    at = children - 1 if spec["residual"] == "last" else 0 if spec["residual"] == "first" else children - 2
    stored.insert(at, residual)
    if spec["reverseActions"]:
        stored.reverse()
    return stored, denominator


def probability_boxes(raw, denominator=65535, units=1, hands=169):
    """One-code-unit storage uncertainty; residual errors accumulate safely.

    Intersecting intervals with [0,1] bounds the possible true probabilities;
    this does not clamp or replace the decoded point values. A point overflow
    and an infeasible quantization envelope are separate questions.
    """
    if type(units) is not int or units < 0 or denominator <= 0:
        raise ValueError("invalid quantization interval")
    if any(len(row) != hands or any(type(v) is not int or not 0 <= v <= denominator for v in row) for row in raw):
        raise ValueError("invalid raw probability vectors")
    lo = [[max(Fraction(0), Fraction(v - units, denominator)) for v in row] for row in raw]
    hi = [[min(Fraction(1), Fraction(v + units, denominator)) for v in row] for row in raw]
    remainder_lo = [max(Fraction(0), 1 - sum(row[h] for row in hi)) for h in range(hands)]
    remainder_hi = [min(Fraction(1), 1 - sum(row[h] for row in lo)) for h in range(hands)]
    if any(a > b for a, b in zip(remainder_lo, remainder_hi)):
        raise ValueError("infeasible quantization envelope")
    return [*lo, remainder_lo], [*hi, remainder_hi]


def reach_boxes(model):
    result, policies = {}, {}
    by = {n["index"]: n for n in model["nodes"]}
    for node in model["nodes"]:
        if node["kind"] in (0, 1):
            policies[node["index"]] = probability_boxes(node["strategy"]["rawU16"])
        parent = by.get(node["parentIndex"])
        if parent is None:
            lower = [[Fraction(1)] * 169 for _ in range(2)]
            upper = [[Fraction(1)] * 169 for _ in range(2)]
        else:
            old_lo, old_hi = result[parent["index"]]
            lower, upper = [row.copy() for row in old_lo], [row.copy() for row in old_hi]
            p_lo, p_hi = policies[parent["index"]]
            actor, action = parent["actor"], node["childIndex"]
            lower[actor] = [a * b for a, b in zip(lower[actor], p_lo[action])]
            upper[actor] = [a * b for a, b in zip(upper[actor], p_hi[action])]
        result[node["index"]] = lower, upper
    return result, policies


def ev_box(table, hero, lower, upper, stack, committed, dead=0):
    if len(lower) != 169 or len(upper) != 169 or any(not 0 <= a <= b for a, b in zip(lower, upper)):
        raise ValueError("invalid range box")
    if not 0 <= committed <= stack or dead < 0:
        raise ValueError("invalid all-in ledger")
    pot, cost = 2 * stack + dead, stack - committed
    n_lo = n_hi = d_lo = d_hi = Fraction(0)
    for j, (low, high) in enumerate(zip(lower, upper)):
        ij, ji = hero * 169 + j, j * 169 + hero
        total = 2 * (table.counts[ij] + table.counts[ji] + table.ties[ij])
        coefficient = pot * (2 * table.counts[ji] + table.ties[ij]) - cost * total
        n_lo += coefficient * (low if coefficient >= 0 else high)
        n_hi += coefficient * (high if coefficient >= 0 else low)
        d_lo += total * low
        d_hi += total * high
    if not d_hi:
        return None
    if not d_lo:
        return Fraction(-cost), Fraction(pot - cost)
    endpoints = (n_lo / d_lo, n_lo / d_hi, n_hi / d_lo, n_hi / d_hi)
    return max(Fraction(-cost), min(endpoints)), min(Fraction(pot - cost), max(endpoints))


def regret_lower(ev_lower, ev_upper, call_lower, call_upper):
    if ev_lower > ev_upper or not 0 <= call_lower <= call_upper <= 1:
        raise ValueError("invalid regret box")
    if ev_upper < 0:
        return -ev_upper * call_lower
    if ev_lower > 0:
        return ev_lower * (1 - call_upper)
    return Fraction(0)


def load_models(index_path):
    """Fresh strict traversal and identity check; candidate JSON is not an oracle."""
    index = json.loads(Path(index_path).read_text(encoding="utf-8"))
    models = []
    for entry in index["files"]:
        with CfrReader(entry["source"]) as reader:
            digest = hashlib.sha256(reader.data).hexdigest()
            if digest != entry["sha256"]:
                raise ValueError("source identity mismatch: " + entry["identity"])
            if not all(v == 1 for row in reader.root_ranges() for v in row):
                raise ValueError("nonuniform root range not supported")
            summary = summarize(reader.data)
            model = reconstruct_preflop(summary)
            for node in model["nodes"]:
                if node["kind"] in (0, 1):
                    count = node["strategyBytes"] // 2
                    flat = struct.unpack_from(f"<{count}H", reader.data, node["strategyOffset"])
                    node["strategy"] = dict(rawU16=[list(flat[i:i + 169]) for i in range(0, count, 169)])
                elif node["kind"] == 2:
                    payload = record_payload(reader.data, read_header(reader.data, node["offset"]))
                    cache_offset, cache_bytes = payload[3:5]
                    if cache_bytes:
                        values = struct.unpack_from("<5304f", reader.data, cache_offset + 4)
                        if not all(math.isfinite(v) for v in values):
                            raise ValueError("nonfinite preflop cache")
                        node["cachePrefixRaw"] = [list(values[i:i + 169]) for i in range(0, 5304, 1326)]
                        node["cacheTailNonzero"] = sum(v != 0 for start in range(0, 5304, 1326)
                                                       for v in values[start + 169:start + 1326])
            models.append((entry, model))
    return models


def terminal_nodes(model):
    for node in model["nodes"]:
        if node["kind"] not in (0, 1):
            continue
        children = [n for n in model["nodes"] if n["parentIndex"] == node["index"]]
        if (len(children) == 2 and {n["action"] for n in children} == {"call", "fold"}
                and all(n["kind"] == 3 for n in children)
                and node["contributions"][1 - node["actor"]] == model["root"]["stack"]
                and node["contributions"][node["actor"]] < model["root"]["stack"]):
            yield node, children


def score_hypothesis(models, table, spec, orders):
    import numpy as np
    compatible = np.array(table.compatible, dtype=float).reshape(169, 169)
    twice_total = 2 * (np.array(table.counts, dtype=float).reshape(169, 169)
                       + np.array(table.counts, dtype=float).reshape(169, 169).T
                       + np.array(table.ties, dtype=float).reshape(169, 169))
    twice_wins = (2 * np.array(table.counts, dtype=float).reshape(169, 169).T
                  + np.array(table.ties, dtype=float).reshape(169, 169))
    permutation = [orders[spec["classOrder"]].index(c) for c in table.classes]
    rows, invalid = [], []
    for entry, model in models:
        policies, reaches = {}, {}
        by = {n["index"]: n for n in model["nodes"]}
        try:
            for node in model["nodes"]:
                if node["kind"] in (0, 1):
                    numbers, denominator = decode_strategy(node["strategy"]["rawU16"], node["children"], spec)
                    policies[node["index"]] = (np.array(numbers, dtype=float) / denominator)[:, permutation]
                parent = by.get(node["parentIndex"])
                reach = np.ones((2, 169)) if parent is None else reaches[parent["index"]].copy()
                if parent is not None:
                    reach[parent["actor"]] *= policies[parent["index"]][node["childIndex"]]
                reaches[node["index"]] = reach
        except ValueError as error:
            invalid.append(dict(source=entry["identity"], path=node["path"], reason=str(error)))
            continue
        if entry["identity"].startswith("HU_Rake/"):
            continue
        for node, children in terminal_nodes(model):
            actor, stack = node["actor"], model["root"]["stack"]
            own, opponent = reaches[node["index"]][actor], reaches[node["index"]][1 - actor]
            denominator = twice_total @ opponent
            valid = denominator > 0
            eq = np.divide(twice_wins @ opponent, denominator, out=np.zeros(169), where=valid)
            ev = eq * (2 * stack + node["contributions"][2]) - (stack - node["contributions"][actor])
            call = policies[node["index"]][next(c["childIndex"] for c in children if c["action"] == "call")]
            mass = own * (compatible @ opponent)
            joint = float(mass.sum())
            if not joint:
                rows.append(dict(source=entry["identity"], path=node["path"], status="unavailable-zero-reach"))
                continue
            # Unknown equities have zero compatible joint mass and contribute
            # nothing; the placeholder above is never published as an equity.
            gap = float(mass @ (np.maximum(ev, 0) - call * ev))
            bb = model["root"]["pot"][0]
            rows.append(dict(source=entry["identity"], path=node["path"], status="conditional-diagnostic",
                             conditionalRegretBB=gap / joint / bb,
                             rootReach=joint / ROOT_DEALS, singleNodeRootGainBB=gap / ROOT_DEALS / bb))
    valid_rows = [row for row in rows if row["status"] == "conditional-diagnostic"]
    return dict(hypothesis=spec, invalidSources=invalid, cases=rows, comparedCases=len(valid_rows),
                medianConditionalRegretBB=float(np.median([r["conditionalRegretBB"] for r in valid_rows])) if valid_rows else None,
                maximumConditionalRegretBB=max((r["conditionalRegretBB"] for r in valid_rows), default=None),
                maximumSingleNodeRootGainBB=max((r["singleNodeRootGainBB"] for r in valid_rows), default=None),
                interpretation="descriptive one-factor sensitivity; not a quality threshold or original-policy certification")


def audit_quantization(models, table):
    results = []
    for entry, model in models:
        if entry["identity"].startswith("HU_Rake/"):
            continue
        point_reach = exact_reach(model)
        ranges, policies = reach_boxes(model)
        for node, children in terminal_nodes(model):
            actor, stack, bb = node["actor"], model["root"]["stack"], model["root"]["pot"][0]
            point = edge_values(table, table.classes, node, children, point_reach[node["index"]], stack, bb)
            low, high = ranges[node["index"]]
            own_lo, own_hi = low[actor], high[actor]
            opp_lo, opp_hi = low[1 - actor], high[1 - actor]
            masses_lo = [own_lo[i] * sum(table.compatible[i * 169 + j] * opp_lo[j] for j in range(169)) for i in range(169)]
            masses_hi = [own_hi[i] * sum(table.compatible[i * 169 + j] * opp_hi[j] for j in range(169)) for i in range(169)]
            joint_hi = sum(masses_hi)
            action = next(c["childIndex"] for c in children if c["action"] == "call")
            policy_lo, policy_hi = policies[node["index"]]
            rows, gain_lo = [], Fraction(0)
            for i, hand in enumerate(table.classes):
                bounds = ev_box(table, i, opp_lo, opp_hi, stack, node["contributions"][actor], node["contributions"][2])
                if bounds is None:
                    rows.append(dict(hand=hand, status="unavailable-zero-compatible-mass"))
                    continue
                ev_lo, ev_hi = bounds
                p_lo, p_hi = policy_lo[action][i], policy_hi[action][i]
                regret = regret_lower(ev_lo, ev_hi, p_lo, p_hi)
                gain_lo += masses_lo[i] * regret
                point_ev = point["rows"][i]["callVsFoldSourceChips"]
                if point_ev is not None:
                    exact_ev = Fraction(int(point_ev["numerator"]), int(point_ev["denominator"]))
                    if not ev_lo <= exact_ev <= ev_hi:
                        raise ValueError("point EV escaped quantization interval")
                rows.append(dict(hand=hand, nominalEVAvailable=point_ev is not None,
                                 callProbabilityLower=rational(p_lo), callProbabilityUpper=rational(p_hi),
                                 callVsFoldBBLower=rational(ev_lo / bb), callVsFoldBBUpper=rational(ev_hi / bb),
                                 localRegretBBLower=rational(regret / bb), guaranteedPositiveReach=masses_lo[i] > 0))
            nominal_regret = Fraction(int(point["nodeConditionalExpectedRegret"]["numerator"]),
                                       int(point["nodeConditionalExpectedRegret"]["denominator"])) / bb
            results.append(dict(source=entry["identity"], sourceSha256=entry["sha256"], publicPath=node["path"],
                                sourceNodeOffset=node["offset"], nominalConditionalRegretBB=rational(nominal_regret),
                                conditionalRegretBBLower=rational(gain_lo / joint_hi / bb) if joint_hi else None,
                                singleNodeRootGainBBLower=rational(gain_lo / ROOT_DEALS / bb),
                                rootReachLower=rational(sum(masses_lo) / ROOT_DEALS), rootReachUpper=rational(joint_hi / ROOT_DEALS),
                                positiveReachRowsWithPositiveRegretLower=sum(r.get("guaranteedPositiveReach", False)
                                    and int(r["localRegretBBLower"]["numerator"]) > 0 for r in rows), rows=rows))
    return results


def run_audit(index_path, table, output):
    output = Path(output)
    output.mkdir(parents=True, exist_ok=False)
    (output / "STATUS.json").write_text('{"status":"incomplete"}\n', encoding="utf-8")
    catalogue = hypothesis_catalogue(table.classes)
    orders = class_orders(table.classes)
    (output / "hypothesis-plan.json").write_text(json.dumps(dict(hypotheses=catalogue, classOrders=orders,
        design="fixed one-factor alternatives; not exhaustive or fitted", quantizationCodeUnits=1), indent=2) + "\n", encoding="utf-8")
    models = load_models(index_path)
    hypotheses = [score_hypothesis(models, table, spec, orders) for spec in catalogue]
    quantization = audit_quantization(models, table)
    from .cache_balance import audit_prefixes
    prefix_report, prefix_rows = audit_prefixes(models, catalogue)
    with gzip.open(output / "cache-prefix-cases.jsonl.gz", "wt", encoding="utf-8") as stream:
        for row in prefix_rows:
            stream.write(json.dumps(row, separators=(",", ":")) + "\n")
    (output / "cache-prefix-audit.json").write_text(json.dumps(prefix_report, indent=2) + "\n", encoding="utf-8")
    with gzip.open(output / "quantization-cases.jsonl.gz", "wt", encoding="utf-8") as stream:
        for case in quantization:
            stream.write(json.dumps(case, separators=(",", ":")) + "\n")
    (output / "hypothesis-results.json").write_text(json.dumps(hypotheses, indent=2) + "\n", encoding="utf-8")
    report = dict(schema="riverline-frequency-hypothesis-audit/1", status="diagnostic-completed-policy-unverified",
                  sources=[dict(source=e["identity"], sha256=e["sha256"], nodes=len(m["nodes"])) for e, m in models],
                  sourceFiles=len(models), hypotheses=len(catalogue), noRakeTerminalCases=len(quantization),
                  quantizationCodeUnits=1, quantizationScope="independent stored-probability error within one code unit; last-action residual accumulates errors",
                  casesWithPositiveRegretLower=sum(int(c["singleNodeRootGainBBLower"]["numerator"]) > 0 for c in quantization),
                  positiveReachRowsWithPositiveRegretLower=sum(c["positiveReachRowsWithPositiveRegretLower"] for c in quantization),
                  maximumSingleNodeRootGainBBLower=max((c["singleNodeRootGainBBLower"] for c in quantization), key=lambda v: Fraction(int(v["numerator"]), int(v["denominator"]))),
                  sourceFrequencyCertified=False, sourceEquilibriumCertified=False, admittedToProduct=False,
                  cachePrefixBalance=prefix_report,
                  interpretation="conditional robustness and finite-hypothesis evidence; cannot distinguish all codec/order errors from original convergence",
                  doNotSumNodeRegrets=True, equityTableSha256=table.sha256)
    (output / "audit.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    (output / "STATUS.json").write_text('{"status":"completed-policy-unverified"}\n', encoding="utf-8")
    return report


def main():
    import argparse
    import sys
    from .exact_equity import EquityCounts
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path, help="full recovery receipt")
    parser.add_argument("--table", type=Path, required=True)
    parser.add_argument("--class-order-log", type=Path, required=True)
    parser.add_argument("--hand-order-log", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True, help="new output directory")
    args = parser.parse_args()
    try:
        classes = args.class_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[1].split()
        hands = args.hand_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[2].split()
        table = EquityCounts(args.table, classes, hands)
        result = run_audit(args.index, table, args.output)
        print(json.dumps({key: result[key] for key in ("status", "sourceFiles", "hypotheses", "noRakeTerminalCases",
              "casesWithPositiveRegretLower", "positiveReachRowsWithPositiveRegretLower")}))
        return 0
    except (ValueError, OSError, KeyError, IndexError, TypeError) as error:
        print(json.dumps(dict(ok=False, error=str(error))), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
