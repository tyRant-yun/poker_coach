"""Bound game-value changes under approximately suit-symmetric private priors."""
import argparse
from fractions import Fraction
import json
from pathlib import Path

from .hand_trace import CARDS
from .suit_turn_analysis import make_model, transform_hand
from .turn_chance_audit import digest, f32_weights, joint_mass, save


def total_variation(a, b, pairs):
    za, zb = joint_mass(a, pairs), joint_mass(b, pairs)
    if min(za, zb) <= 0:
        raise ValueError("zero compatible joint prior")
    masks = [sum(1 << c for c in pair) for pair in pairs]
    rows = [[(mask, wa, wb) for mask, wa, wb in zip(masks, ra, rb, strict=True) if wa or wb]
            for ra, rb in zip(a, b, strict=True)]
    difference = 0
    comparisons = 0
    for mask0, a0, b0 in rows[0]:
        for mask1, a1, b1 in rows[1]:
            if mask0 & mask1:
                continue
            difference += abs(a0*a1*zb-b0*b1*za)
            comparisons += 1
    return Fraction(difference, 2*za*zb), comparisons


def run(base_path, decomposition_path, output):
    base = json.loads(base_path.read_text(encoding="utf-8"))
    if base["board"] != ["2s", "2d", "4s"] or base["pot"] != 8600 or base["stack"] != 5700:
        raise ValueError("undeclared base game")
    decomposition = json.loads(decomposition_path.read_text(encoding="utf-8"))
    models = {row["turn"]: row for row in decomposition["models"]}
    hands = list(base["ranges"][0])
    if set(hands) != set(base["ranges"][1]) or len(hands) != 1326:
        raise ValueError("incomplete hand domain")
    pairs = [(CARDS.index(h[:2]), CARDS.index(h[2:])) for h in hands]
    index = {h: i for i, h in enumerate(hands)}
    mapped = [index[transform_hand(h)] for h in hands]
    factors = f32_weights(base, hands)
    # Root payoffs in this centered game lie within [-pot/2-stack, pot/2+stack].
    # For every fixed strategy profile |E_P u-E_Q u| <= payoff_span*TV(P,Q).
    # The same bound survives min/max; add both approximate games' NashConv.
    payoff_span = base["pot"] + 2*base["stack"]
    plan = dict(schema="riverline-suit-prior-stability-plan/1", baseSha256=digest(base_path),
                decompositionSha256=digest(decomposition_path), scriptSha256=digest(Path(__file__)),
                payoffSpanCentibb=payoff_span, numericToleranceCentibb=.05,
                bound="payoffSpan*jointPriorTV + 2*(halfNashConvA+halfNashConvB) + tolerance")
    save(output.with_suffix(".plan.json"), plan)
    results = []
    for rank in "23456789TJQKA":
        c, h = rank+"c", rank+"h"
        turn = CARDS.index(c)
        a = [[w if turn not in pair else 0 for w, pair in zip(row, pairs, strict=True)] for row in factors]
        b = [[row[j] if turn not in pair else 0 for pair, j in zip(pairs, mapped, strict=True)] for row in factors]
        tv, count = total_variation(a, b, pairs)
        reports = []
        for card in (c, h):
            path = Path(models[card]["report"])
            if digest(path) != models[card]["reportSha256"]:
                raise ValueError("turn evidence changed")
            report = json.loads(path.read_text(encoding="utf-8"))
            if report["input"] != make_model(base, card, card):
                raise ValueError("turn game has different menus or ranges")
            reports.append(report)
        delta = abs(reports[0]["centeredRootEv"][0]-reports[1]["centeredRootEv"][0])
        sensitivity = payoff_span*float(tv)
        numerical = 2*sum(r["exploitability"] for r in reports)+.05
        row = dict(turns=[c, h], exactJointPriorTV=str(tv), jointPriorTV=float(tv),
                   compatiblePairComparisons=count, priorValueBoundCentibb=sensitivity,
                   numericalBoundCentibb=numerical, observedValueDifferenceCentibb=delta,
                   combinedBoundCentibb=sensitivity+numerical, passed=delta <= sensitivity+numerical)
        results.append(row)
        print(json.dumps(row), flush=True)
    result = dict(schema="riverline-suit-prior-stability/1", plan=plan, comparisons=results,
                  allPassed=all(r["passed"] for r in results),
                  originalCacheSemanticsCertified=False, sourceFrequencyCertified=False,
                  qualification="value-only bound for the declared full-range check/shove games; no bound on individual action frequencies")
    save(output, result)
    if not result["allPassed"]:
        raise ValueError("a suit-pair value difference exceeded the prior-sensitivity bound")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("base", "decomposition", "output"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    run(args.base, args.decomposition, args.output)
