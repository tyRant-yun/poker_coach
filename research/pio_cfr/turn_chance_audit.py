"""Exact hidden-card turn probabilities and an all-turn game decomposition."""
import argparse
from fractions import Fraction
import gzip
import hashlib
import json
import math
from pathlib import Path
import struct

from .hand_trace import CARDS
from .oracle import hand_class
from .postflop_balance import compatible_masses
from .suit_turn_analysis import make_model, solve


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save(path, value):
    with path.open("x", encoding="utf-8") as stream:
        json.dump(value, stream, indent=2)
        stream.write("\n")


def source_weights(graph, classes, hands, base):
    """Recover exact factor numerators; compare all native input f32 bits."""
    if base["board"] != [CARDS[51-c] for c in graph["nodes"]["13"]["board"]]:
        raise ValueError("unexpected source flop")
    if (base["pot"], base["stack"], base["locks"], base["treeLines"],
            base["turnBets"], base["riverBets"]) != (8600, 5700, [], [], [5700]*2, [5700]*2):
        raise ValueError("base is not the declared forced-check/check future game")
    if len(set(hands)) != 1326 or len(set(classes)) != 169:
        raise ValueError("incomplete hand/class domain")
    result = []
    for player, node in enumerate(("13", "17")):
        parent = graph["nodes"][node]
        if graph["nodes"][str(parent["children"][1])]["action"] != "check":
            raise ValueError("source action order changed")
        denominator = graph["preflopReach"]["denominators"][player] * 65535
        weights = []
        for i, hand in enumerate(hands):
            number = (0 if set(base["board"]).intersection((hand[:2], hand[2:])) else
                      graph["preflopReach"]["numerators"][player][classes.index(hand_class(hand))]
                      * parent["policyNumerators"][1][i])
            if struct.pack("<f", number/denominator) != struct.pack("<f", base["ranges"][player][hand]):
                raise ValueError(f"source/native f32 range mismatch: {player}, {hand}")
            weights.append(number)
        result.append(weights)
    return result


def joint_mass(weights, pairs):
    return sum(w*m for w, m in zip(weights[0], compatible_masses(weights[1], pairs), strict=True))


def probabilities(weights, pairs, board):
    total = joint_mass(weights, pairs)
    if total <= 0:
        raise ValueError("zero compatible joint range")
    turns = [t for t in range(52) if t not in board]
    masses = {}
    for turn in turns:
        filtered = [[w if turn not in pair else 0 for w, pair in zip(row, pairs, strict=True)]
                    for row in weights]
        masses[turn] = joint_mass(filtered, pairs)
    if sum(masses.values()) != 45*total:
        raise ValueError("turn chance conservation failed")
    return total, {t: Fraction(m, 45*total) for t, m in masses.items()}


def direct_card_occupancy(weights, pairs):
    """Independent pair enumeration, with four private-card occupancy counts."""
    masks = [sum(1 << c for c in pair) for pair in pairs]
    sides = [[(pair, mask, w) for pair, mask, w in zip(pairs, masks, row, strict=True) if w]
             for row in weights]
    total, occupancy, count = 0, [0]*52, 0
    for pair0, mask0, w0 in sides[0]:
        for pair1, mask1, w1 in sides[1]:
            if mask0 & mask1:
                continue
            mass = w0*w1
            total += mass
            count += 1
            for c in (*pair0, *pair1):
                occupancy[c] += mass
    if sum(occupancy) != 4*total:
        raise ValueError("private-card occupancy conservation failed")
    return total, occupancy, count


def f32_weights(base, hands):
    rows = []
    for row in base["ranges"]:
        fractions = [Fraction(struct.unpack("<f", struct.pack("<f", row[h]))[0]) for h in hands]
        denominator = max(f.denominator for f in fractions)
        rows.append([f.numerator*(denominator//f.denominator) for f in fractions])
    return rows


def hero_probabilities(weights, pairs, hands, board, hero, player):
    index = hands.index(hero)
    if weights[player][index] <= 0:
        raise ValueError("probe hero has zero source factor")
    hero_pair = pairs[index]
    opposite = [w if not set(pair).intersection(hero_pair) else 0
                for w, pair in zip(weights[1-player], pairs, strict=True)]
    total = sum(opposite)
    if not total:
        raise ValueError("probe hero has zero compatible opponent mass")
    probabilities = {}
    for t in range(52):
        if t in board or t in hero_pair:
            probabilities[CARDS[t]] = Fraction(0)
        else:
            probabilities[CARDS[t]] = Fraction(sum(w for w, pair in zip(opposite, pairs, strict=True)
                                                   if t not in pair), 45*total)
    if sum(probabilities.values()) != 1:
        raise ValueError("private-view turn probabilities do not sum to one")
    return dict(hero=hero, player=player, probabilities={t: str(p) for t, p in probabilities.items()})


def run(args):
    args.output.mkdir(exist_ok=False)
    base = json.loads(args.base.read_text(encoding="utf-8"))
    graph = json.loads(gzip.decompress(args.graph.read_bytes()))
    classes = (args.proofs/"class-order.log").read_text(encoding="utf-8").split("__RIVERLINE_END__")[1].split()
    hands = (args.proofs/"hand-order.log").read_text(encoding="utf-8").split("__RIVERLINE_END__")[2].split()
    study_plan = json.loads((args.prior/"plan.json").read_text(encoding="utf-8"))
    if graph["sha256"] != study_plan["sourceSha256"] or digest(args.base) != study_plan["baseInputSha256"]:
        raise ValueError("source identity/base input differs from frozen suit study")
    flop = json.loads(args.flop_report.read_text(encoding="utf-8"))
    if flop["input"] != base or flop["stopReason"] != "quality-target":
        raise ValueError("flop report has a different input or no qualified result")
    plan = dict(schema="riverline-turn-chance-plan/1", sourceSha256=graph["sha256"],
                inputFiles={str(p): digest(p) for p in (args.graph, args.base, args.flop_report,
                            args.proofs/"class-order.log", args.proofs/"hand-order.log")},
                solverBinarySha256=digest(args.exe), scriptSha256=digest(Path(__file__)),
                targetTurnHalfNashConvCentibb=0.1, numericToleranceCentibb=0.05,
                rootBound="2*flopHalfNashConv + sum(P(t)*2*turnHalfNashConv) + numericTolerance",
                assumptions=study_plan["assumptions"], sourcePolicyRecovered=False)
    save(args.output/"plan.json", plan)
    pairs = [(CARDS.index(h[:2]), CARDS.index(h[2:])) for h in hands]
    board = [CARDS.index(c) for c in base["board"]]
    weights = source_weights(graph, classes, hands, base)
    total, chance = probabilities(weights, pairs, board)
    direct, occupancy, pair_count = direct_card_occupancy(weights, pairs)
    if direct != total or any(chance[t] != Fraction(total-occupancy[t], 45*total) for t in chance):
        raise ValueError("independent pair enumeration disagrees with chance probabilities")
    _, native_chance = probabilities(f32_weights(base, hands), pairs, board)
    rows = [dict(turn=CARDS[t], exactSourceProbability=str(p), probability=float(p),
                 exactNativeF32Probability=str(native_chance[t]),
                 privateCardOccupancyProbability=str(Fraction(occupancy[t], total))) for t, p in chance.items()]
    chance_report = dict(schema="riverline-turn-chance-audit/1", exactProbabilitySum=str(sum(chance.values())),
                         independentJointPairs=pair_count, reconstructedF32RangeComparisons=2652,
                         maxSourceVersusNativeProbabilityDifference=float(max(abs(chance[t]-native_chance[t]) for t in chance)),
                         turns=rows, heroViews=[hero_probabilities(weights, pairs, hands, board, h, 1)
                                               for h in ("KsQs", "AhAd")],
                         sourceFrequencyCertified=False)
    save(args.output/"chance.json", chance_report)
    reports, models = {}, []
    for t in chance:
        card = CARDS[t]
        expected = make_model(base, card, card)
        prior = args.prior/card/"solution.json"
        if prior.exists():
            report = json.loads(prior.read_text(encoding="utf-8"))
            if report["input"] != expected or report["stopReason"] != "quality-target" or report["exploitability"] > .1:
                raise ValueError("existing turn report does not match frozen subgame")
            source_path = prior
        else:
            report = solve(args.exe, expected, args.output/card)
            source_path = args.output/card/"solution.json"
        if any(len(row) != 1128 for row in report["privateCards"]):
            raise ValueError("turn game is not the full declared range")
        reports[t] = report
        models.append(dict(turn=card, reused=prior.exists(), report=str(source_path),
                           reportSha256=digest(source_path), iterations=report["iterations"],
                           halfNashConvCentibb=report["exploitability"],
                           centeredRootEvCentibb=report["centeredRootEv"]))
        print(json.dumps(models[-1]), flush=True)
    mean = [math.fsum(float(native_chance[t])*reports[t]["centeredRootEv"][p] for t in chance) for p in (0, 1)]
    source_mean = [math.fsum(float(chance[t])*reports[t]["centeredRootEv"][p] for t in chance) for p in (0, 1)]
    uniform = [math.fsum(r["centeredRootEv"][p] for r in reports.values())/49 for p in (0, 1)]
    bound = 2*flop["exploitability"] + math.fsum(float(native_chance[t])*2*reports[t]["exploitability"] for t in chance) + .05
    errors = [abs(a-b) for a, b in zip(mean, flop["centeredRootEv"], strict=True)]
    result = dict(schema="riverline-turn-decomposition/1", models=models,
                  parentCenteredValueCentibb=flop["centeredRootEv"],
                  weightedTurnValueCentibb=mean, exactSourceWeightedTurnValueCentibb=source_mean,
                  uniformTurnValueCentibb=uniform, parentErrorsCentibb=errors,
                  declaredBoundCentibb=bound, passed=max(errors) <= bound,
                  sourcePolicyRecovered=False, originalCacheSemanticsCertified=False)
    save(args.output/"decomposition.json", result)
    if not result["passed"]:
        raise ValueError("all-turn decomposition exceeded its predeclared bound; preserve evidence")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("exe", "graph", "proofs", "base", "flop_report", "prior", "output"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    run(args)
