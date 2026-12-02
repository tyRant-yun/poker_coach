"""Check the showdown-equity martingale for each positive-reach private hand."""
import argparse
from fractions import Fraction
import json
import math
from pathlib import Path

from .hand_trace import CARDS
from .postflop_balance import compatible_masses
from .turn_chance_audit import digest, f32_weights, joint_mass, save


def run(base_path, parent_path, decomposition_path, output):
    base = json.loads(base_path.read_text(encoding="utf-8"))
    parent = json.loads(parent_path.read_text(encoding="utf-8"))
    decomposition = json.loads(decomposition_path.read_text(encoding="utf-8"))
    if base != parent["input"] or len(base["board"]) != 3:
        raise ValueError("different parent input or non-flop game")
    plan = dict(schema="riverline-hand-equity-conservation-plan/1", baseSha256=digest(base_path),
                parentSha256=digest(parent_path), decompositionSha256=digest(decomposition_path),
                scriptSha256=digest(Path(__file__)), tolerance=1e-5,
                formula="Equity(h,flop)=sum_t P(t|h,public-prefix)*Equity(h,flop+t)",
                scope="showdown equity at subgame entry; not per-hand equilibrium EV")
    save(output.with_suffix(".plan.json"), plan)
    hands = list(base["ranges"][0])
    lookup = {h: i for i, h in enumerate(hands)}
    pairs = [(CARDS.index(h[:2]), CARDS.index(h[2:])) for h in hands]
    factors = f32_weights(base, hands)
    total = joint_mass(factors, pairs)
    marginal = [compatible_masses(factors[1-p], pairs) for p in (0, 1)]
    conditional, equities, public_mass = {}, {}, {}
    for model in decomposition["models"]:
        card = model["turn"]
        turn = CARDS.index(card)
        path = Path(model["report"]) if "report" in model else decomposition_path.parent/card/"solution.json"
        if digest(path) != model["reportSha256"]:
            raise ValueError("turn report changed")
        root = json.loads(path.read_text(encoding="utf-8"))["sampleNodes"][0]
        if root["board"] != [*base["board"], card]:
            raise ValueError("incorrect turn report board")
        equities[turn] = [dict(zip(root["privateCards"][p], root["equity"][p], strict=True)) for p in (0, 1)]
        filtered = [[w if turn not in pair else 0 for pair, w in zip(pairs, row, strict=True)] for row in factors]
        conditional[turn] = [compatible_masses(filtered[1-p], pairs) for p in (0, 1)]
        # Both players' private-view laws must marginalize to the same public law.
        totals = [sum(w*m for w, m in zip(filtered[p], conditional[turn][p], strict=True)) for p in (0, 1)]
        if totals[0] != totals[1]:
            raise ValueError("public/private probability marginalization failed")
        public_mass[turn] = totals[0]
    if len(conditional) != 49 or sum(public_mass.values()) != 45*total:
        raise ValueError("incomplete public turn partition")
    rows, skipped = [], []
    root = parent["sampleNodes"][0]
    for player in (0, 1):
        for hero, expected in zip(root["privateCards"][player], root["equity"][player], strict=True):
            index = lookup[hero]
            denominator = 45*marginal[player][index]
            if denominator <= 0:
                skipped.append(dict(player=player, hero=hero, reason="zero-compatible-opponent-mass"))
                continue
            legal = [t for t in conditional if t not in pairs[index]]
            numerators = {t: conditional[t][player][index] for t in legal}
            if sum(numerators.values()) != denominator:
                raise ValueError("private-view turn probabilities do not sum to one")
            terms = []
            for t, mass in numerators.items():
                if mass:
                    value = equities[t][player].get(hero)
                    if value is None or not math.isfinite(value):
                        raise ValueError("missing equity on positive turn probability")
                    terms.append(float(Fraction(mass, denominator))*value)
            actual = math.fsum(terms)
            # Fair negative controls know hero's cards but ignore the range-dependent chance law.
            uniform = math.fsum(equities[t][player][hero] for t in legal)/len(legal)
            public_normalizer = sum(public_mass[t] for t in legal)
            public_only = math.fsum(float(Fraction(public_mass[t], public_normalizer))*equities[t][player][hero]
                                    for t in legal)
            rows.append(dict(player=player, hero=hero, parentEquity=expected, weightedTurnEquity=actual,
                             absoluteError=abs(actual-expected), legalPublicTurnCount=len(legal),
                             uniformRemainingDeckError=abs(uniform-expected),
                             publicProbabilityRenormalizedError=abs(public_only-expected)))
    result = dict(schema="riverline-hand-equity-conservation/1", plan=plan,
                  checkedHands=len(rows), unavailable=skipped,
                  maxAbsoluteError=max(r["absoluteError"] for r in rows),
                  maxUniformRemainingDeckError=max(r["uniformRemainingDeckError"] for r in rows),
                  uniformRemainingDeckFailures=sum(r["uniformRemainingDeckError"] > plan["tolerance"] for r in rows),
                  maxPublicProbabilityRenormalizedError=max(r["publicProbabilityRenormalizedError"] for r in rows),
                  publicProbabilityRenormalizedFailures=sum(r["publicProbabilityRenormalizedError"] > plan["tolerance"] for r in rows),
                  rows=rows, sourceFrequencyCertified=False, sourceHandMappingCertified=False)
    result["passed"] = result["maxAbsoluteError"] <= plan["tolerance"]
    save(output, result)
    if not result["passed"]:
        raise ValueError("a private-hand equity martingale exceeded its declared tolerance")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("base", "parent", "decomposition", "output"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    run(args.base, args.parent, args.decomposition, args.output)
