"""Test raw flop-cache units against independently re-solved turn/river games."""
from hashlib import sha256
import json
from pathlib import Path
import subprocess

from .hand_trace import CARDS
from .native_source_audit import fetch
from .native_turn_resolve import menus, read_subtree


def compare_value_bracket(root, comparisons, native_value):
    means = []
    for player in (0, 1):
        rows = [r for r in comparisons if r["player"] == player]
        weights = root["compatibleWeights"][player]
        mass = sum(weights)
        if mass <= 0 or len(rows) != len(weights):
            raise ValueError("unavailable joint range mass")
        means.append({key: sum(w * r[key] for w, r in zip(weights, rows, strict=True)) / mass
                      for key in ("nativeGlobalSourceChips", "rawCurrent", "rawLater")})
    # If the later planes are exact best-response values against one zero-sum
    # strategy profile, equilibrium V0 belongs to [-BR1, BR0].
    lower, upper = -means[1]["rawLater"], means[0]["rawLater"]
    return dict(rangeWeightedMeans=means, conditionalGameValueBracket=dict(
        conditionalOnLaterPlanesBeingBR=True, lower=lower, upper=upper,
        nativeValue=native_value, nativeInside=lower <= native_value <= upper,
        sourceCurrentSum=sum(v["rawCurrent"] for v in means),
        sourceHalfNashConv=(upper-lower)/2,
        units="source chips under direct unscaled cache hypothesis"))


def resolve_cache(exe, entry, offset, output):
    output.mkdir(exist_ok=False)
    request = output / "queries.json"
    nodes = read_subtree(exe, entry, offset, request)
    cached = nodes[offset]
    if cached["kind"] != "chance" or not cached["hasCache"] or cached["childCount"] != 1:
        raise ValueError("expected a saved single-template flop cache")
    if len(cached["boardRaw"]) != 3:
        raise ValueError("expected flop cache")
    paid, other, dead = cached["contributions"]
    if paid != other or dead:
        raise ValueError("matched zero-dead-money ledger required")
    request.write_text(json.dumps(dict(expectedSha256=entry["sha256"], queries=[])), encoding="utf-8")
    meta = json.loads(subprocess.check_output([exe, "query-cfr", entry["source"], request]))
    bb, stack = meta["bigBlindSourceChips"], meta["stackSourceChips"]
    turn, deal = menus(nodes, cached["children"][0]["offset"], stack)
    if deal["kind"] != "chance" or deal["childCount"] != 1:
        raise ValueError("expected one saved river template")
    river, end = menus(nodes, deal["children"][0]["offset"], stack)
    if end["kind"] != "terminal":
        raise ValueError("river must terminate")
    ranges = [{}, {}]
    queries = [dict(offset=offset, rangePlayer=p, rangeStart=s) for p in (0, 1) for s in range(0, 1326, 64)]
    for value in fetch(exe, entry, queries, request):
        page = value["rangePage"]
        for row in page["rows"]:
            if row["status"] not in ("blocked-private-hand", "candidate-player-reach", "zero-player-reach-under-hypotheses"):
                raise ValueError("unavailable range")
            ranges[page["player"]][row["hand"]] = row["point"]
    def chips(value):
        if value * 100 % bb:
            raise ValueError("fractional centibb")
        return value * 100 // bb
    amount = chips(stack - paid)
    # Both flop checks are already in the conditioned ranges. A check-only
    # current street sends those exact ranges into all legal turn cards.
    spec = dict(schemaVersion=7, caseId=f"cache-unit-test-{entry['sha256'][:12]}-{offset}",
                board=[CARDS[51-c] for c in cached["boardRaw"]], pot=chips(paid + other), stack=amount,
                ranges=ranges, treeLines=[], turnBets=[amount if v else 0 for v in turn],
                riverBets=[amount if v else 0 for v in river], locks=[],
                limits=dict(maxIterations=4000, targetExploitability=1.0, maxSeconds=300, maxMemoryBytes=2**31))
    model, result = output / "input.json", output / "solution.json"
    model.write_text(json.dumps(spec, separators=(",", ":")), encoding="utf-8")
    preflight = json.loads(subprocess.check_output([exe, "preflight-wide-postflop-page", model]))
    with (output / "progress.log").open("xb") as log:
        subprocess.run([exe, "measure-wide-postflop", model, result], stderr=log, timeout=330, check=True)
    solution = json.loads(result.read_text(encoding="utf-8"))
    positive = [sum(v > 0 for v in row.values()) for row in ranges]
    if [len(row) for row in solution["privateCards"]] != positive:
        raise ValueError("positive combo count changed")
    import numpy as np
    root = solution["sampleNodes"][0]
    queries = [dict(offset=offset, hand=h) for cards in root["privateCards"] for h in cards]
    values = iter(fetch(exe, entry, queries, request))
    comparisons = []
    for player in (0, 1):
        for hand, native_ev in zip(root["privateCards"][player], root["ev"][player], strict=True):
            raw = next(values)["cache"]["planes"]
            physical = native_ev * bb / 100 - paid
            comparisons.append(dict(player=player, hand=hand, nativeGlobalSourceChips=physical,
                                    rawCurrent=raw[player]["rawFloat32"], rawLater=raw[player+2]["rawFloat32"]))
    fits = []
    for player in (0, 1):
        # One player calibrates, the other is a held-out test. Also record the
        # direct physical-unit comparison with no fitted parameters.
        selected = [row for row in comparisons if row["player"] == player]
        held = [row for row in comparisons if row["player"] != player]
        x = np.array([[r["nativeGlobalSourceChips"], 1.] for r in selected])
        coefficients, _, _, _ = np.linalg.lstsq(x, [r["rawCurrent"] for r in selected], rcond=None)
        residuals = [r["rawCurrent"] - (coefficients[0]*r["nativeGlobalSourceChips"]+coefficients[1]) for r in held]
        fits.append(dict(trainPlayer=player, coefficients=coefficients.tolist(),
                         heldoutRMSE=float(np.sqrt(np.mean(np.square(residuals)))),
                         heldoutMaxAbsoluteResidual=max(map(abs, residuals))))
    direct = [r["nativeGlobalSourceChips"] - r["rawCurrent"] for r in comparisons]
    native_value = solution["centeredRootEv"][0] * bb / 100
    report = dict(source=entry["identity"], sourceSha256=entry["sha256"], cacheOffset=offset,
                  assumedBoard=spec["board"], turnCanJam=turn, riverCanJam=river,
                  iterations=solution["iterations"], stopReason=solution["stopReason"],
                  halfNashConvCentibb=solution["exploitability"], memoryBytes=solution["memoryBytes"],
                  elapsedMs=solution["elapsedMs"], positiveCombos=positive, preflight=preflight,
                  inputSha256=sha256(model.read_bytes()).hexdigest(), solutionSha256=sha256(result.read_bytes()).hexdigest(),
                  physicalOrigin="native expected winnings * bb/100 minus equal preflop/flop invested source chips",
                  **compare_value_bracket(root, comparisons, native_value),
                  targetReached=solution["stopReason"] == "quality-target" and solution["exploitability"] <= 1.0,
                  directRMSE=float(np.sqrt(np.mean(np.square(direct)))), directMaxAbsoluteResidual=max(map(abs, direct)),
                  affineDiagnostics=fits, comparisons=comparisons, valueSemanticsCertified=False,
                  assumptions=["zero rake", "candidate decoded ranges", "saved turn/river menus apply to all legal public cards",
                               "local equilibrium newly computed, source strategy version unknown"])
    with (output / "comparison.json").open("x", encoding="utf-8") as stream:
        json.dump(report, stream, separators=(",", ":"))
        stream.write("\n")
    return {k: v for k, v in report.items() if k != "comparisons"}


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("exe", "index", "traces", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    entries = {e["identity"]: e for e in json.loads(args.index.read_text(encoding="utf-8"))["files"]}
    args.output.mkdir(exist_ok=False)
    for trace in json.loads(args.traces.read_text(encoding="utf-8"))["traces"]:
        entry = entries[trace["source"]]
        if trace["sourceSha256"] != entry["sha256"]:
            raise ValueError("source and trace mismatch")
        cache = trace["selectedFlopBranch"]["path"][-1]["nodeOffset"]
        print(json.dumps(resolve_cache(args.exe, entry, cache, args.output / entry["sha256"][:12])), flush=True)
