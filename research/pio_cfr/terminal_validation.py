"""Separate exact-oracle acceptance from proprietary mixed-API reproduction."""
from fractions import Fraction
import gzip
import hashlib
import json
from pathlib import Path

from .edge_dataset import require_evidence
from .exact_equity import call_vs_fold, rational
from .oracle import hand_class


def fraction(record):
    value = Fraction(int(record["numerator"]), int(record["denominator"]))
    if record["numerator"] != str(value.numerator) or record["denominator"] != str(value.denominator) or record["approximate"] != float(value):
        raise ValueError("noncanonical rational record")
    return value


def cases(directory):
    with gzip.open(Path(directory) / "cases.jsonl.gz", "rt", encoding="utf-8") as stream:
        return [json.loads(line) for line in stream]


def case_hash(case):
    return hashlib.sha256(json.dumps(case, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def direct_errors(case, raw):
    lines = raw.splitlines()
    if len(lines) != 3:
        raise ValueError("commercial preflop response must have3 lines")
    equities = [float(x) for x in lines[0].split()]
    if len(case["rows"]) != 169 or len(equities) != 169 or any(not 0 <= eq <= 1 for eq in equities):
        raise ValueError("commercial equity dimensions or values")
    pot = 2 * case["effectiveStackSourceChips"] + case["cumulativeContributions"][2]
    cost = case["callIncrementSourceChips"]
    max_eq = max_ev = 0
    signs = 0
    for i, row in enumerate(case["rows"]):
        if row["equity"] is None:
            continue
        eq, ev = fraction(row["equity"]), fraction(row["callVsFoldSourceChips"])
        actual_ev = equities[i] * pot - cost
        max_eq = max(max_eq, abs(equities[i] - float(eq)))
        max_ev = max(max_ev, abs(actual_ev - float(ev)))
        signs += abs(float(ev)) > pot * 1e-6 and (actual_ev > 0) != (ev > 0)
    return dict(maxEquityError=max_eq, maxEVErrorSourceChips=max_ev, stableSignMismatches=signs,
                passed=max_eq <= 1e-6 and max_ev <= pot * 1e-6 and signs == 0)


def compare_mixed_api(session, directory, hands):
    all_cases, checks = cases(directory), []
    session.request("set_threads 1")
    session.request("set_range OOP " + " ".join(["1"] * 1326))
    for case in all_cases:
        numbers = list(map(int, case["opponentNumerators"]))
        original_denominator = int(case["opponentCommonDenominator"])
        for scale, denominator in (("original", original_denominator), ("max-normalized", max(numbers))):
            weights = dict(zip(case["classOrder"], (n / denominator for n in numbers)))
            command = "set_range IP " + " ".join(format(weights[hand_class(hand)], ".17g") for hand in hands)
            session.request(command)
            raw = session.request("calc_eq_preflop OOP")
            checks.append(dict(caseSha256=case_hash(case), source=case["source"], path=case["publicPath"], scale=scale,
                               **direct_errors(case, raw),
                               inputRangeCommandSha256=hashlib.sha256(command.encode()).hexdigest(), rawEngineResponse=raw))
    return dict(schema="riverline-terminal-mixed-api-check/1", cases=len(all_cases), checks=checks,
                equityTolerance=1e-6, evTolerance="final matched pot *1e-6 source chips",
                inputCasesSha256=hashlib.sha256((Path(directory) / "cases.jsonl.gz").read_bytes()).hexdigest(),
                directMixedPrecisionGate="reported per case; never overrides exact-oracle evidence",
                sourceFrequencyCertified=False)


def qualify_dataset(directory, table, pio, independent, mixed, *, write=True):
    directory = Path(directory)
    if write and (directory / "bundle-manifest.json").exists():
        raise ValueError("sealed bundle cannot be rewritten; verify with write=False")
    require_evidence(table, pio, independent)
    all_cases = cases(directory)
    if mixed["inputCasesSha256"] != hashlib.sha256((directory / "cases.jsonl.gz").read_bytes()).hexdigest():
        raise ValueError("mixed-api evidence dataset mismatch")
    # The Pio pure-class measurements are a separate read path, not a second
    # poker algorithm. Convexity gives an exact bound on their mixed estimate.
    pure = [[Fraction(0) for _ in range(169)] for _ in range(169)]
    for column in pio["rows"]:
        j = table.classes.index(column["className"])
        values = [Fraction(word) for word in column["raw"].splitlines()[0].split()]
        for i, value in enumerate(values):
            pure[i][j] = value
    basis_error = Fraction(0)
    for j in range(169):
        unit = [int(k == j) for k in range(169)]
        for i in range(169):
            basis_error = max(basis_error, abs(pure[i][j] - table.equity(i, unit)))
    max_blend_error = Fraction(0)
    exact_rows = stable_rows = direct_cases = reachable_rows = recommendation_rows = 0
    precision_withheld, direct_payloads = [], []
    for case in all_cases:
        if case.get("schema") != "riverline-exact-terminal-assumption/1" or case.get("sourcePolicyQualification") != "unverified" or case.get("admittedToProduct") is not False:
            raise ValueError("case cannot claim original-policy or product admission")
        if case["classOrder"] != table.classes or case["feeAssumption"]["rakeSourceChips"] != 0:
            raise ValueError("case class/fee contract mismatch")
        if case["actor"] not in (0, 1) or case["bigBlindSourceChips"] <= 0:
            raise ValueError("case actor/units contract")
        if case["callIncrementSourceChips"] != case["effectiveStackSourceChips"] - case["cumulativeContributions"][case["actor"]]:
            raise ValueError("call increment differs from cumulative ledger")
        opponent, own = list(map(int, case["opponentNumerators"])), list(map(int, case["ownNumerators"]))
        masses = [own[i] * table.compatibility_mass(i, opponent) for i in range(169)]
        joint = sum(masses)
        if not joint or len(case["rows"]) != 169:
            raise ValueError("case has invalid reach/dimensions")
        conditional_regret = Fraction(0)
        for i, row in enumerate(case["rows"]):
            if row["hand"] != table.classes[i]:
                raise ValueError("case class row order")
            expected = table.equity(i, opponent)
            if expected is None:
                if row["equity"] is not None or row["recommendationAvailable"]:
                    raise ValueError("unknown row incorrectly filled")
                continue
            if fraction(row["equity"]) != expected:
                raise ValueError("case equity differs from count oracle")
            actor = case["actor"]
            ev = call_vs_fold(expected, case["effectiveStackSourceChips"], case["cumulativeContributions"][actor], case["cumulativeContributions"][2])
            if fraction(row["callVsFoldSourceChips"]) != ev or fraction(row["callVsFoldBB"]) != ev / case["bigBlindSourceChips"]:
                raise ValueError("case EV/units mismatch")
            if fraction(row["conditionalClassMass"]) != Fraction(masses[i], joint):
                raise ValueError("conditional mass mismatch")
            policy = fraction(row["sourceCallCandidate"])
            if not 0 <= policy <= 1:
                raise ValueError("invalid source-candidate probability")
            regret = max(Fraction(0), ev) - policy * ev
            if fraction(row["sourceCandidateLocalRegret"]) != regret:
                raise ValueError("incorrect local candidate-regret arithmetic")
            conditional_regret += Fraction(masses[i], joint) * regret
            direction = "call" if ev > 0 else "fold" if ev < 0 else "indifferent"
            if row["modelBestAction"] != direction:
                raise ValueError("incorrect exact decision sign")
            bound = table.decision_sign_bound(i, opponent, case["effectiveStackSourceChips"], case["cumulativeContributions"][actor], case["cumulativeContributions"][2])
            if bound != row["rangeWeightSignBound"]:
                raise ValueError("incorrect sensitivity interval")
            if row["recommendationAvailable"] != (masses[i] > 0 and bound["signStable"]):
                raise ValueError("recommendation reach/stability mismatch")
            compatible = [opponent[j] * table.compatible[i * 169 + j] for j in range(169)]
            blend = sum((mass * pure[i][j] for j, mass in enumerate(compatible)), Fraction(0)) / sum(compatible)
            error = abs(blend - expected)
            if error > basis_error:
                raise ValueError("convex basis-error bound violated")
            max_blend_error = max(max_blend_error, error)
            exact_rows += 1
            stable_rows += bound["signStable"]
            reachable_rows += masses[i] > 0
            recommendation_rows += row["recommendationAvailable"]
        if fraction(case["nodeConditionalExpectedRegret"]) != conditional_regret:
            raise ValueError("incorrect conditional node-regret arithmetic")
        checks = [check for check in mixed["checks"] if check["caseSha256"] == case_hash(case)]
        if len(checks) != 2 or {check["scale"] for check in checks} != {"original", "max-normalized"}:
            raise ValueError("both predefined engine scales required")
        for check in checks:
            recomputed = direct_errors(case, check["rawEngineResponse"])
            if any(check[key] != value for key, value in recomputed.items()):
                raise ValueError("mixed-api evidence summary differs from raw response")
        passed = all(check["passed"] for check in checks)
        direct_cases += passed
        if passed:
            direct_payloads.append(case)
        if not passed:
            precision_withheld.append(dict(source=case["source"], path=case["publicPath"], reason="direct-mixed-api-precision-gate",
                                           errors=[{k:check[k] for k in ("scale", "maxEquityError", "maxEVErrorSourceChips", "passed")} for check in checks]))
    accepted = dict(schema="riverline-terminal-numerical-qualification/1", status="accepted-exact-model-oracle; source-policy-unverified",
                    exactCases=len(all_cases), exactHandRows=exact_rows, signStableUnderDeclaredWeightBox=stable_rows,
                    reachableHandRows=reachable_rows, counterfactualOnlyHandRows=exact_rows - reachable_rows,
                    recommendationRowsUnderExplicitModel=recommendation_rows,
                    pureClassCommercialCells=28561, independentAlgorithmCells=independent["selectedCells"],
                    maximumPureBasisError=rational(basis_error), maximumConvexReconstructionError=rational(max_blend_error),
                    directMixedApiCasesPassedBothScales=direct_cases, directMixedApiCasesTotal=len(all_cases),
                    directMixedApiPrecisionWithheld=precision_withheld, directApiToleranceUnchanged=1e-6,
                    sourceFrequencyCertified=False, sourceEquilibriumCertified=False, admittedToProduct=False,
                    scope="exact terminal EV under declared no-rake and decoded-range hypotheses; not recovered Pio EV or certified GTO",
                    doNotSumNodeRegrets=True)
    if write:
        with gzip.open(directory / "direct-reproduction-cases.jsonl.gz", "wt", encoding="utf-8", compresslevel=6) as stream:
            for case in direct_payloads:
                stream.write(json.dumps(case, separators=(",", ":")) + "\n")
        (directory / "numerical-qualification.json").write_text(json.dumps(accepted, indent=2) + "\n", encoding="utf-8")
        generation = json.loads((directory / "acceptance.json").read_text(encoding="utf-8"))
        generation.update(status=accepted["status"], numericalQualification="numerical-qualification.json",
                          directMixedApiCasesPassedBothScales=direct_cases, directMixedApiCasesTotal=len(all_cases))
        (directory / "acceptance.json").write_text(json.dumps(generation, indent=2) + "\n", encoding="utf-8")
        (directory / "STATUS.json").write_text(json.dumps(dict(status="qualified-exact-model-oracle", qualification="numerical-qualification.json")) + "\n", encoding="utf-8")
    elif (directory / "direct-reproduction-cases.jsonl.gz").exists():
        with gzip.open(directory / "direct-reproduction-cases.jsonl.gz", "rt", encoding="utf-8") as stream:
            subset = [json.loads(line) for line in stream]
        if [case_hash(case) for case in subset] != [case_hash(case) for case in direct_payloads]:
            raise ValueError("direct-reproduction subset differs from qualified case set")
    return accepted


def seal_bundle(directory):
    directory = Path(directory)
    manifest = directory / "bundle-manifest.json"
    if manifest.exists():
        raise ValueError("bundle is already sealed")
    files = {}
    for path in sorted(directory.rglob("*")):
        if path.is_file():
            files[path.relative_to(directory).as_posix()] = dict(bytes=path.stat().st_size,
                                                               sha256=hashlib.sha256(path.read_bytes()).hexdigest())
    manifest.write_text(json.dumps(dict(schema="riverline-terminal-bundle/1", files=files), indent=2) + "\n", encoding="utf-8")
    return files


def verify_seal(directory):
    directory = Path(directory).resolve()
    manifest = json.loads((directory / "bundle-manifest.json").read_text(encoding="utf-8"))
    files = manifest["files"]
    for name in files:
        target = (directory / name).resolve()
        if not target.is_relative_to(directory) or Path(name).is_absolute():
            raise ValueError("bundle path escapes packet")
    actual = {path.relative_to(directory).as_posix() for path in directory.rglob("*") if path.is_file()} - {"bundle-manifest.json"}
    if actual != set(files):
        raise ValueError("bundle file set mismatch")
    for name, identity in files.items():
        path = directory / name
        if path.stat().st_size != identity["bytes"] or hashlib.sha256(path.read_bytes()).hexdigest() != identity["sha256"]:
            raise ValueError("bundle hash mismatch: " + name)
    return len(files)
