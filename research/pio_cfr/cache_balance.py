"""Label-agnostic conservation hypotheses for preflop cache prefixes.

The planes remain opaque. An observed balance does not by itself identify EV,
BR, normalization, or the class labels. In particular, no extra class-combo
multiplicity belongs in the hypothesis tested here.
"""
from fractions import Fraction
import math
from statistics import median

from .exact_equity import exact_reach, rational


def coefficients(planes, hands):
    if len(planes) != 2 or any(len(row) != hands for row in planes):
        raise ValueError("two matching prefix planes required")
    if any(not math.isfinite(v) for row in planes for v in row):
        raise ValueError("nonfinite prefix value")
    return [[Fraction(v) for v in row] for row in planes]


def balance_box(planes, lower, upper, hands=169):
    values = coefficients(planes, hands)
    if len(lower) != 2 or len(upper) != 2 or any(len(row) != hands for row in [*lower, *upper]):
        raise ValueError("range box dimensions")
    if any(not 0 <= a <= b <= 1 for lr, hr in zip(lower, upper) for a, b in zip(lr, hr)):
        raise ValueError("range box outside probability domain")
    low = high = Fraction(0)
    for p in range(2):
        for i, value in enumerate(values[p]):
            low += value * (lower[p][i] if value >= 0 else upper[p][i])
            high += value * (upper[p][i] if value >= 0 else lower[p][i])
    return low, high


def point_balance(planes, weights, hands=169):
    values = coefficients(planes, hands)
    if len(weights) != 2 or any(len(row) != hands for row in weights):
        raise ValueError("point range dimensions")
    terms = [values[p][i] * weights[p][i] for p in range(2) for i in range(hands)]
    return sum(terms, Fraction(0)), sum(map(abs, terms), Fraction(0))


def audit_prefixes(models, specs):
    from .frequency_audit import decode_strategy, reach_boxes
    rows = []
    for entry, model in models:
        point = exact_reach(model)
        ranges, _ = reach_boxes(model)
        for node in model["nodes"]:
            if "cachePrefixRaw" not in node:
                continue
            reach = point[node["index"]]
            weights = [[Fraction(n, reach["denominators"][p]) for n in reach["numerators"][p]] for p in range(2)]
            value, magnitude = point_balance(node["cachePrefixRaw"][:2], weights)
            lo, hi = balance_box(node["cachePrefixRaw"][:2], *ranges[node["index"]])
            if not lo <= value <= hi:
                raise ValueError("point cache balance escaped range envelope")
            other, other_magnitude = point_balance(node["cachePrefixRaw"][2:], weights)
            rows.append(dict(source=entry["identity"], sourceSha256=entry["sha256"], publicPath=node["path"],
                             sourceNodeOffset=node["offset"], rawPrefixPlanes=node["cachePrefixRaw"],
                             unusedTailNonzero=node["cacheTailNonzero"],
                             zeroRakeAssumption=not entry["identity"].startswith("HU_Rake/"),
                             plane01Balance=rational(value), plane01AbsoluteTermSum=rational(magnitude),
                             relativePlane01Balance=float(abs(value) / magnitude) if magnitude else None,
                             balanceLower=rational(lo), balanceUpper=rational(hi), zeroInsideOneCodeEnvelope=lo <= 0 <= hi,
                             plane23Balance=rational(other), plane23AbsoluteTermSum=rational(other_magnitude),
                             semantics="opaque paired cache prefixes; no EV/BR or normalization identified"))
    # Class-order alternatives cannot affect this raw-index conservation test.
    # Compare only byte/layout/action interpretations, with identical cache data.
    sensitivities = []
    for spec in specs:
        if spec["classOrder"] != "current-UPI":
            continue
        errors, invalid = [], []
        for entry, model in models:
            if entry["identity"].startswith("HU_Rake/"):
                continue
            policies, reaches = {}, {}
            by = {n["index"]: n for n in model["nodes"]}
            file_errors = []
            try:
                for node in model["nodes"]:
                    if node["kind"] in (0, 1):
                        numbers, denominator = decode_strategy(node["strategy"]["rawU16"], node["children"], spec)
                        policies[node["index"]] = [[Fraction(v, denominator) for v in row] for row in numbers]
                    parent = by.get(node["parentIndex"])
                    weights = [[Fraction(1)] * 169 for _ in range(2)] if parent is None else [row.copy() for row in reaches[parent["index"]]]
                    if parent is not None:
                        actor = parent["actor"]
                        weights[actor] = [a * b for a, b in zip(weights[actor], policies[parent["index"]][node["childIndex"]])]
                    reaches[node["index"]] = weights
                    if "cachePrefixRaw" in node:
                        balance, magnitude = point_balance(node["cachePrefixRaw"][:2], weights)
                        if magnitude:
                            file_errors.append(float(abs(balance) / magnitude))
            except ValueError as error:
                invalid.append(dict(source=entry["identity"], reason=str(error)))
                continue
            errors.extend(file_errors)
        sensitivities.append(dict(hypothesis=spec["id"], comparedCaches=len(errors), invalidSources=invalid,
                                  maximumRelativeBalance=max(errors, default=None),
                                  medianRelativeBalance=median(errors) if errors else None))
    no_rake = [row for row in rows if row["zeroRakeAssumption"]]
    nontrivial = [row for row in no_rake if int(row["plane01AbsoluteTermSum"]["numerator"]) > 0]
    return dict(schema="riverline-cache-prefix-balance/1", totalPreflopCaches=len(rows),
                noRakeCaches=len(no_rake), rakeCachesWithheldFromZeroSum=len(rows) - len(no_rake),
                prefixLength=169, onDiskPlaneLength=1326, totalUnusedTailNonzero=sum(row["unusedTailNonzero"] for row in rows),
                noRakeZeroInsideOneCodeEnvelope=sum(row["zeroInsideOneCodeEnvelope"] for row in no_rake),
                noRakeNontrivialCaches=len(nontrivial), noRakeTrivialZeroMagnitudeCaches=len(no_rake) - len(nontrivial),
                noRakeNontrivialZeroInsideEnvelope=sum(row["zeroInsideOneCodeEnvelope"] for row in nontrivial),
                maximumNoRakeRelativeBalance=max((row["relativePlane01Balance"] for row in no_rake if row["relativePlane01Balance"] is not None), default=None),
                interpretation="label-agnostic conservation supports a range-weighted aggregate interpretation; planes remain opaque",
                sourceClassOrderCertified=False, sourceFrequencyCertified=False, actionEVRecovered=False,
                codecSensitivity=sensitivities), rows
