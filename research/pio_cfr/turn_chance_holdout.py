"""Validate all-turn decomposition on a second frozen source-derived game."""
import argparse
import copy
import json
import math
from pathlib import Path

from .hand_trace import CARDS
from .suit_turn_analysis import solve
from .turn_chance_audit import digest, direct_card_occupancy, f32_weights, probabilities, save


def turn_model(base, card):
    model = copy.deepcopy(base)
    jam = dict(kind="all-in", amount=base["stack"])
    lines = ([[jam]] if base["turnBets"][0] else [])
    if base["turnBets"][1]:
        lines.append([dict(kind="check"), jam])
    model.update(caseId=f"holdout-{card}", board=[*base["board"], card], treeLines=lines,
                 turnBets=[0, 0], limits=dict(maxIterations=10000, targetExploitability=.1,
                                            maxSeconds=120, maxMemoryBytes=2**31))
    model["ranges"] = [{h: w if card not in (h[:2], h[2:]) else 0 for h, w in row.items()}
                       for row in base["ranges"]]
    return model


def run(args):
    args.output.mkdir(exist_ok=False)
    base = json.loads(args.base.read_text(encoding="utf-8"))
    parent = json.loads(args.parent.read_text(encoding="utf-8"))
    qualifications = json.loads(args.qualification.read_text(encoding="utf-8"))["models"]
    matches = [m for m in qualifications if m["inputSha256"] == digest(args.base)
               and m["solutionSha256"] == digest(args.parent)]
    if len(matches) != 1 or parent["input"] != base or parent["stopReason"] != "quality-target":
        raise ValueError("unqualified or mismatched frozen parent model")
    if (len(base["board"]) != 3 or base["treeLines"] or base["locks"]
            or any(b not in (0, base["stack"]) for b in base["turnBets"]+base["riverBets"])):
        raise ValueError("expected a check-only flop with check/shove future menus")
    hands = list(base["ranges"][0])
    if len(hands) != 1326 or set(hands) != set(base["ranges"][1]):
        raise ValueError("full combo slots required")
    plan = dict(schema="riverline-turn-holdout-plan/1", source=matches[0]["source"],
                sourceSha256=matches[0]["sourceSha256"], cacheOffset=matches[0]["cacheOffset"],
                baseSha256=digest(args.base), parentSha256=digest(args.parent),
                scriptSha256=digest(Path(__file__)), solverBinarySha256=digest(args.exe),
                targetHalfNashConvCentibb=.1, numericToleranceCentibb=.05,
                bound="2*parentHalfNC + sum(P(t)*2*turnHalfNC) + .05",
                assumptions=matches[0]["assumptions"], sourcePolicyRecovered=False)
    save(args.output/"plan.json", plan)
    pairs = [(CARDS.index(h[:2]), CARDS.index(h[2:])) for h in hands]
    factors = f32_weights(base, hands)
    total, chance = probabilities(factors, pairs, [CARDS.index(c) for c in base["board"]])
    direct, occupancy, pair_count = direct_card_occupancy(factors, pairs)
    if direct != total or any((total-occupancy[t])*p.denominator != p.numerator*45*total for t, p in chance.items()):
        raise ValueError("direct compatible-pair count disagrees with chance probabilities")
    save(args.output/"chance.json", dict(exactProbabilitySum=str(sum(chance.values())),
         independentJointPairs=pair_count,
         turns=[dict(turn=CARDS[t], exactNativeF32Probability=str(p), probability=float(p)) for t, p in chance.items()]))
    reports, rows = {}, []
    for t, probability in chance.items():
        card = CARDS[t]
        model = turn_model(base, card)
        report = solve(args.exe, model, args.output/card)
        reports[t] = report
        row = dict(turn=card, probability=float(probability),
                   positiveComboCounts=[len(h) for h in report["privateCards"]],
                   inputSha256=digest(args.output/card/"input.json"),
                   reportSha256=digest(args.output/card/"solution.json"),
                   halfNashConvCentibb=report["exploitability"], iterations=report["iterations"],
                   centeredRootEvCentibb=report["centeredRootEv"])
        rows.append(row)
        print(json.dumps(row), flush=True)
    mean = [math.fsum(float(p)*reports[t]["centeredRootEv"][player] for t, p in chance.items()) for player in (0, 1)]
    errors = [abs(a-b) for a, b in zip(mean, parent["centeredRootEv"], strict=True)]
    bound = 2*parent["exploitability"]+math.fsum(float(p)*2*reports[t]["exploitability"] for t, p in chance.items())+.05
    result = dict(schema="riverline-turn-holdout-decomposition/1", models=rows,
                  parentCenteredValueCentibb=parent["centeredRootEv"], weightedTurnValueCentibb=mean,
                  parentErrorsCentibb=errors, declaredBoundCentibb=bound, passed=max(errors) <= bound,
                  sourcePolicyRecovered=False, originalCacheSemanticsCertified=False)
    save(args.output/"decomposition.json", result)
    if not result["passed"]:
        raise ValueError("held-out all-turn decomposition exceeded its predeclared bound")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("exe", "base", "parent", "qualification", "output"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    run(args)
