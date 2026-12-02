"""Test suit constraints, saved deal templates and full-range turn responses."""
from collections import Counter
from fractions import Fraction
from functools import lru_cache
import hashlib
from itertools import combinations
import json
import math
from pathlib import Path
import struct
import subprocess

from .hand_trace import CARDS
from .recovery import CfrReader

SWAP = dict(c="h", h="c", d="d", s="s")
PROBES = ("AhAd", "AsAd", "KsQs", "KcQc", "4h4c", "2h2c")


def transform_card(card):
    return card[0] + SWAP[card[1]]


def transform_hand(hand):
    cards = [transform_card(hand[:2]), transform_card(hand[2:])]
    return "".join(sorted(cards, key=CARDS.index, reverse=True))


def template_audit(entries):
    results = []
    for entry in entries:
        counts = Counter()
        expected = None
        with CfrReader(entry["source"]) as reader:
            if hashlib.sha256(reader.data).hexdigest() != entry["sha256"]:
                raise ValueError("source identity changed")
            for index, record in enumerate(reader.records()):
                h = record.header
                if expected is not None:
                    parent, board = expected
                    if record.parent_index != parent:
                        raise ValueError("first chance child is not adjacent")
                    added = h.board[len(board)]
                    lowest = next(c for c in range(52) if c not in board)
                    counts[f"board{len(board)}FirstChildren"] += 1
                    counts[f"board{len(board)}AddedCode{added}"] += 1
                    counts["lowestUnusedCardMatches"] += added == lowest
                    counts["lowestUnusedCardMismatches"] += added != lowest
                    expected = None
                if h.kind == 2 and h.board_count in (3, 4):
                    counts["futureChanceNodes"] += 1
                    counts["nonSingleChildChanceNodes"] += h.children != 1
                    expected = index, list(h.board[:h.board_count])
            if expected:
                raise ValueError("missing final deal child")
        results.append(dict(source=entry["identity"], sourceSha256=entry["sha256"], counts=counts))
    return results


def range_asymmetry(ranges):
    result = []
    for player, weights in enumerate(ranges):
        differences = [abs(w - weights[transform_hand(hand)]) for hand, w in weights.items()]
        result.append(dict(player=player, relativeL1=sum(differences)/sum(weights.values()),
                           maxAbsoluteDifference=max(differences)))
    return result


def make_model(base, turn, name, *, swapped=False, locked=False):
    data = json.loads(json.dumps(base))
    data.update(caseId=name, board=[*base["board"], turn],
                treeLines=[[dict(kind="all-in", amount=base["stack"])],
                           [dict(kind="check"), dict(kind="all-in", amount=base["stack"])]],
                turnBets=[0, 0], locks=[],
                limits=dict(maxIterations=10000, targetExploitability=0.1,
                            maxSeconds=120, maxMemoryBytes=2**31))
    data["ranges"] = [{h: w if turn not in (h[:2], h[2:]) else 0.
                       for h, w in weights.items()} for weights in base["ranges"]]
    if swapped:
        data["board"] = [transform_card(c) for c in data["board"]]
        data["ranges"] = [{transform_hand(h): w for h, w in row.items()} for row in data["ranges"]]
    if locked:
        data["locks"] = [
            dict(path=[], allocations={h: [0, 1] for h, w in data["ranges"][0].items() if w > 0}),
            dict(path=[1], allocations={h: [0.63, 0.37] for h, w in data["ranges"][1].items() if w > 0})]
    return data


def solve(exe, model, output):
    output.mkdir(exist_ok=False)
    inp, out = output / "input.json", output / "solution.json"
    inp.write_text(json.dumps(model, separators=(",", ":")), encoding="utf-8")
    with (output / "progress.log").open("xb") as log:
        subprocess.run([exe, "measure-wide-postflop", inp, out], stderr=log, timeout=135, check=True)
    report = json.loads(out.read_text(encoding="utf-8"))
    if report["stopReason"] != "quality-target" or report["exploitability"] > model["limits"]["targetExploitability"]:
        raise ValueError("turn model did not reach its requested quality")
    for p in (0, 1):
        if len(report["privateCards"][p]) != sum(w > 0 for w in model["ranges"][p].values()):
            raise ValueError("positive input combos changed")
    return report


def features(board, hand):
    if set(board).intersection((hand[:2], hand[2:])):
        return dict(blocked=True)
    counts = Counter(c[1] for c in [*board, hand[:2], hand[2:]])
    return dict(blocked=False, spadesInHand=sum(c[1] == "s" for c in (hand[:2], hand[2:])),
                madeFlush=max(counts.values()) >= 5, fourToFlush=max(counts.values()) == 4)


def probe(node, player, hand):
    feature = features(node["board"], hand)
    if feature["blocked"]:
        return dict(hand=hand, status="blocked", features=feature)
    key = frozenset((hand[:2], hand[2:]))
    index = next((i for i, h in enumerate(node["privateCards"][player])
                  if frozenset((h[:2], h[2:])) == key), None)
    if index is None:
        return dict(hand=hand, status="zero-input-reach", features=feature)
    count = len(node["privateCards"][player])
    mass = node["compatibleWeights"][player][index]
    if mass <= 0:
        return dict(hand=hand, status="zero-compatible-mass", features=feature)
    if node["player"] != player:
        raise ValueError("probe actor disagrees with query node")
    actions = [dict(action=a, probability=node["strategy"][j*count+index],
                    valueBB=node["actionEv"][j*count+index]/100)
               for j, a in enumerate(node["actions"])]
    return dict(hand=hand, status="derived-model", ownReach=node["weights"][player][index],
                compatibleMass=mass, equity=node["equity"][player][index],
                valueBB=node["ev"][player][index]/100, features=feature, actions=actions)


def summarize(report):
    root, checked, facing = report["sampleNodes"]
    if root["actions"] != ["Check", f"AllIn({report['input']['stack']})"]:
        raise ValueError("unexpected turn menu")
    flush_shares = []
    for p in (0, 1):
        weights = root["compatibleWeights"][p]
        total = sum(weights)
        flush_shares.append(sum(w for h, w in zip(root["privateCards"][p], weights)
                                if features(root["board"], h)["madeFlush"])/total)
    return dict(board=root["board"], iterations=report["iterations"],
                halfNashConvCentibb=report["exploitability"], memoryBytes=report["memoryBytes"],
                centeredValueBB=[v/100 for v in report["centeredRootEv"]],
                inputMadeFlushJointMarginals=flush_shares,
                ipAfterOopCheck=[probe(checked, 1, h) for h in PROBES],
                ipFacingOopShove=[probe(facing, 1, h) for h in PROBES])


def compare_isomorphism(a, b, *, fixed):
    root_delta = abs(a["centeredRootEv"][0]-b["centeredRootEv"][0])
    # Current profile values can each differ from the minimax value by at most
    # its NashConv = 2*halfNashConv. Per-hand equilibrium values are diagnostic.
    bound = 0.05 if fixed else 2*(a["exploitability"]+b["exploitability"])+0.05
    if root_delta > bound:
        raise ValueError("whole-game suit isomorphism exceeded the declared bound")
    maximum, compared, unavailable = 0., 0, 0
    for na, nb in zip(a["sampleNodes"], b["sampleNodes"], strict=True):
        for p in (0, 1):
            indices = {frozenset((h[:2], h[2:])): i for i, h in enumerate(nb["privateCards"][p])}
            for i, h in enumerate(na["privateCards"][p]):
                target = transform_hand(h)
                j = indices[frozenset((target[:2], target[2:]))]
                if na["compatibleWeights"][p][i] <= 0 or nb["compatibleWeights"][p][j] <= 0:
                    unavailable += 1
                    continue
                va, vb = na["ev"][p][i], nb["ev"][p][j]
                if va is None or vb is None or not math.isfinite(va) or not math.isfinite(vb):
                    raise ValueError("nonfinite value on positive compatible reach")
                maximum = max(maximum, abs(va-vb))
                compared += 1
    if fixed and maximum > 0.05:
        raise ValueError("fixed-profile suit-permuted values exceeded 0.05 centibb")
    return dict(fixedProfile=fixed, rootValueDifferenceCentibb=root_delta,
                rootAllowedDifferenceCentibb=bound, maxPerHandValueDifferenceCentibb=maximum,
                comparedHandValues=compared, unavailableZeroJointReachValues=unavailable)


def verify_river_equity(directory, *, conditional=False):
    """Independent rank5 evaluator and exact float32 range-weight arithmetic."""
    from benchmarks.solver.verify_wide_postflop import rank5
    results = []
    cases = ([(turn, "AhAd", node) for turn in ("Js", "Jh") for node in (1, 2)] if conditional else
             [(turn, "KsQs", 2) for turn in ("Js", "Jh", "2h", "4h", "As", "Ac")])
    for turn, hero, node_index in cases:
        report = json.loads((directory / turn / "solution.json").read_text(encoding="utf-8"))
        node = report["sampleNodes"][node_index]
        known = set(node["board"]) | {hero[:2], hero[2:]}
        @lru_cache(None)
        def rank7(cards):
            return max(rank5(hand) for hand in combinations(cards, 5))
        hero_ranks = {r: rank7(tuple(sorted([*node["board"], hero[:2], hero[2:], r])))
                      for r in CARDS if r not in known}
        numerator, denominator = Fraction(0), Fraction(0)
        comparisons = compatible = zero = 0
        for villain, raw_weight in zip(node["privateCards"][0], node["weights"][0], strict=True):
            if known.intersection((villain[:2], villain[2:])):
                continue
            weight = Fraction(struct.unpack("<f", struct.pack("<f", raw_weight))[0])
            if weight < 0:
                raise ValueError("negative opponent reach")
            if not weight:
                zero += 1
                continue
            rivers = [r for r in CARDS if r not in known and r not in (villain[:2], villain[2:])]
            if len(rivers) != 44:
                raise ValueError("incorrect compatible river count")
            twice_wins = 0
            for river in rivers:
                rank = rank7(tuple(sorted([*node["board"], villain[:2], villain[2:], river])))
                twice_wins += (hero_ranks[river] > rank) - (hero_ranks[river] < rank) + 1
            numerator += weight * twice_wins
            denominator += weight * 88
            compatible += 1
            comparisons += 44
        if denominator <= 0:
            raise ValueError("hero has no compatible positive opponent reach")
        equity = numerator / denominator
        native = probe(node, 1, hero)
        actions = {a["action"]: a for a in native["actions"]}
        delta, error_centibb = None, None
        if node_index == 2:
            delta = (report["input"]["pot"] + 2*report["input"]["stack"]) * equity - report["input"]["stack"]
            error_centibb = abs(float(delta) - 100*(actions["Call"]["valueBB"]-actions["Fold"]["valueBB"]))
        equity_error = abs(float(equity)-native["equity"])
        if (error_centibb is not None and error_centibb > 0.05) or equity_error > 1e-5:
            raise ValueError("independent all-in equity/value validation failed")
        results.append(dict(turn=turn, hero=hero, nodeIndex=node_index, compatiblePositiveVillains=compatible,
                            compatibleZeroWeightVillains=zero, enumeratedRivers=comparisons,
                            exactEquity=str(equity), equity=float(equity),
                            exactCallMinusFoldCentibb=str(delta) if delta is not None else None,
                            callMinusFoldBB=float(delta)/100 if delta is not None else None,
                            nativeErrorCentibb=error_centibb, nativeEquityError=equity_error))
        rank7.cache_clear()
        print(json.dumps(results[-1]), flush=True)
    return dict(schema="riverline-suit-turn-independent-equity/1", results=results,
                evaluator="independent Python rank5, complete 7-card subset enumeration",
                ranges="current native BB ranges at the declared node, exact float32 weights",
                sourcePolicyRecovered=False)


def export_development_cases(directory, exe):
    analysis = json.loads((directory / "analysis.json").read_text(encoding="utf-8"))
    equity = json.loads((directory / "independent-equity.json").read_text(encoding="utf-8"))["results"]
    selected = {r["turn"]: r for r in equity}
    cases = []
    for turn in ("As", "Ac"):
        report = json.loads((directory / turn / "solution.json").read_text(encoding="utf-8"))
        node = report["sampleNodes"][2]
        opponent = [dict(hand=h, weightF32Bits=struct.unpack("<I", struct.pack("<f", w))[0])
                    for h, w in zip(node["privateCards"][0], node["weights"][0], strict=True)]
        delta = selected[turn]["callMinusFoldBB"]
        cases.append(dict(caseId=f"suit-sensitive-call-{turn}", board=node["board"], hero="KsQs", actor="SB/IP",
                          potBeforeOopShoveBB=report["input"]["pot"]/100,
                          amountToCallBB=report["input"]["stack"]/100,
                          opponentReachAfterShove=opponent, rangeIncludesHeroConflictingCombos=True,
                          blockerRule="exclude combos sharing a hero or public card when computing matchups",
                          expectedEquity=selected[turn]["exactEquity"], expectedCallMinusFoldBB=delta,
                          bestAction="call" if delta > 0 else "fold", sourcePolicyRecovered=False))
    invalid = json.loads((directory / "Jh" / "input.json").read_text(encoding="utf-8"))
    invalid["board"] = [transform_card(c) for c in invalid["board"]]
    invalid_path = directory / "intentionally-invalid-board-only-permutation.json"
    with invalid_path.open("x", encoding="utf-8") as stream:
        json.dump(invalid, stream)
    check = subprocess.run([exe, "preflight-wide-postflop-page", invalid_path], capture_output=True, timeout=20)
    if check.returncode == 0 or b"board-blocked" not in check.stderr:
        raise ValueError("board-only permutation negative control was not rejected as expected")
    return dict(schema="riverline-suit-development-cases/1", cases=cases,
                suitIsomorphism=analysis["isomorphismChecks"],
                negativeControl=dict(intent="board changed without transforming either range",
                                     expectedRefusal=True, error=check.stderr.decode("utf-8").strip()),
                scope="given-board, given-conditional-range, zero-rake research model",
                qualification="exact river enumeration conditional on supplied model ranges",
                source=analysis["plan"], sourceFrequencyCertified=False)


def run(exe, index, base_path, output):
    output.mkdir(exist_ok=False)
    entries = json.loads(index.read_text(encoding="utf-8"))["files"]
    base = json.loads(base_path.read_text(encoding="utf-8"))
    source = next(e for e in entries if e["identity"] == "100bb_25x_Limp.cfr")
    plan = dict(source=source["identity"], sourceSha256=source["sha256"],
                baseInputSha256=hashlib.sha256(base_path.read_bytes()).hexdigest(),
                turns=["Js", "Jh", "2h", "4h", "As", "Ac"],
                hypothesis="suit permutation requires permuting the board, both ranges and the whole policy",
                controls=["Jh to Jc, both ranges permuted", "same pair with fixed shove/call policy"],
                assumptions=["candidate decoded source ranges", "zero rake", "saved check/shove menus shared by legal public cards"],
                qualityTargetCentibb=0.1, fixedProfileToleranceCentibb=0.05)
    (output / "plan.json").write_text(json.dumps(plan, indent=2)+"\n", encoding="utf-8")
    storage = template_audit(entries)
    (output / "template-audit.json").write_text(json.dumps(storage, indent=2)+"\n", encoding="utf-8")
    reports, summaries = {}, {}
    cases = [(c, c, False, False) for c in plan["turns"]]
    cases += [("Jh-permuted", "Jh", True, False),
              ("Jh-fixed", "Jh", False, True), ("Jh-fixed-permuted", "Jh", True, True)]
    for name, turn, permuted, locked in cases:
        model = make_model(base, turn, name, swapped=permuted, locked=locked)
        report = solve(exe, model, output / name)
        reports[name], summaries[name] = report, summarize(report)
        print(json.dumps(dict(case=name, **{k: v for k, v in summaries[name].items()
                                           if k not in ("ipAfterOopCheck", "ipFacingOopShove")})), flush=True)
    comparisons = [compare_isomorphism(reports["Jh"], reports["Jh-permuted"], fixed=False),
                   compare_isomorphism(reports["Jh-fixed"], reports["Jh-fixed-permuted"], fixed=True)]
    result = dict(schema="riverline-suit-turn-analysis/1", plan=plan, cases=summaries,
                  sourceAfterFlopCheckRangeSuitAsymmetry=range_asymmetry(base["ranges"]),
                  isomorphismChecks=comparisons, originalTurnPolicyRecovered=False,
                  sourceFrequencyCertified=False)
    with (output / "analysis.json").open("x", encoding="utf-8") as stream:
        json.dump(result, stream, indent=2)
        stream.write("\n")
    return result


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("exe", "index", "base", "output"):
        parser.add_argument(name, type=Path)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--equity-only", action="store_true", help="verify saved turn reports without re-solving")
    modes.add_argument("--conditional-equity-only", action="store_true", help="verify AA against check and shove ranges")
    modes.add_argument("--export-cases", action="store_true", help="export fixed-range call/fold regression cases")
    args = parser.parse_args()
    if args.export_cases:
        result = export_development_cases(args.output, args.exe)
        with (args.output / "development-cases.json").open("x", encoding="utf-8") as stream:
            json.dump(result, stream, indent=2)
            stream.write("\n")
        print(json.dumps(dict(cases=len(result["cases"]), sourcePolicyRecovered=False)))
    elif args.equity_only or args.conditional_equity_only:
        result = verify_river_equity(args.output, conditional=args.conditional_equity_only)
        name = "conditional-equity.json" if args.conditional_equity_only else "independent-equity.json"
        with (args.output / name).open("x", encoding="utf-8") as stream:
            json.dump(result, stream, indent=2)
            stream.write("\n")
    else:
        run(args.exe, args.index, args.base, args.output)
