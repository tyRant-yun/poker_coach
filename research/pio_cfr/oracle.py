"""Compare binary candidates to same-source real UPI output without admission.

Agreement is a scoped frequency/order check, not convergence or GTO evidence.
Synthetic references can exercise this code but can never certify frequencies.
"""
import math


def hand_class(hand):
    ranks = "23456789TJQKA"
    if len(hand) != 4 or hand[0] not in ranks or hand[2] not in ranks or hand[1] not in "cdhs" or hand[3] not in "cdhs" or hand[:2] == hand[2:]:
        raise ValueError("invalid reference hand")
    a, b = sorted((hand[0], hand[2]), key=ranks.index, reverse=True)
    return a + b + ("" if a == b else "s" if hand[1] == hand[3] else "o")


def public_lines(model):
    lines = {}
    for node in model["nodes"]:
        path = node["path"]
        if path == "0":
            lines[path] = "r:0"
        else:
            parent = path.rsplit(".", 1)[0]
            label = node["templateLabelCandidate"]
            if node["action"] == "raise":
                token = "b" + label.removeprefix("Raise_")
            elif node["action"] == "fold":
                token = "f"
            elif node["action"] in ("call", "check"):
                token = "c"
            else:
                raise ValueError("unmapped public preflop action")
            lines[path] = lines[parent] + ":" + token
    if len(set(lines.values())) != len(lines):
        raise ValueError("ambiguous derived UPI public lines")
    return lines


def compare_upi(manifest, model, reference, *, frequency_tolerance=2 / 65535, range_tolerance=.0005):
    if manifest["sourceSha256"] != reference.get("sourceSha256"):
        raise ValueError("reference CFR SHA does not match recovered source")
    if not reference.get("status", "").startswith("exported-"):
        raise ValueError("reference is not a completed UPI export")
    order = reference["handOrder"]
    if len(order) != 1326 or len({frozenset((h[:2], h[2:])) for h in order}) != 1326:
        raise ValueError("reference lacks complete1326 distinct combos")
    classes = manifest["candidateClassOrder"]
    if len(classes) != 169 or len(set(classes)) != 169:
        raise ValueError("invalid169 candidate class order")
    indices = [classes.index(hand_class(hand)) for hand in order]
    source_lines = public_lines(model)
    refs = {node["id"]: node for node in reference["nodes"]}
    if len(refs) != len(reference["nodes"]):
        raise ValueError("duplicate UPI reference node")
    expected = set(source_lines.values())
    differences = []
    if expected != set(refs) - {"r"}:
        differences.append(dict(field="paths", missing=sorted(expected - refs.keys()), extra=sorted(refs.keys() - expected - {"r"})))
    if int(reference["effectiveStackRaw"].strip()) != manifest["metadata"]["effectiveStackSourceChips"]:
        differences.append(dict(field="effectiveStack"))
    compared = 0
    frequency_errors, range_errors = 0, 0
    max_frequency = max_range = 0.0
    kinds = {0: "OOP_DEC", 1: "IP_DEC", 2: "SPLIT_NODE", 3: "END_NODE"}
    for node in model["nodes"]:
        line = source_lines[node["path"]]
        ref = refs.get(line)
        if ref is None:
            continue
        if ref["kind"] != kinds[node["kind"]] or ref["board"] or ref["potRaw"] != node["contributions"]:
            differences.append(dict(line=line, field="actor/board/ledger"))
        if "strategy" not in node:
            continue
        children = sorted((child for child in model["nodes"] if child["parentIndex"] == node["index"]), key=lambda child: child["childIndex"])
        expected_children = [source_lines[child["path"]] for child in children]
        actual_children = ref["children"]
        if len(set(actual_children)) != len(actual_children) or set(expected_children) != set(actual_children):
            differences.append(dict(line=line, field="children"))
            continue
        probabilities = node["strategy"]["probabilities"]
        factors = node["candidateReachFactorsByClass"]
        if probabilities is None or factors is None:
            differences.append(dict(line=line, field="candidate-unavailable"))
            continue
        actual = ref["strategy"]
        if len(actual) != len(children) or any(len(row) != 1326 for row in actual):
            raise ValueError("reference strategy dimensions")
        for action_index, child_line in enumerate(expected_children):
            reference_index = actual_children.index(child_line)
            for combo, class_index in enumerate(indices):
                value = actual[reference_index][combo]
                if not math.isfinite(value) or not 0 <= value <= 1:
                    raise ValueError("invalid reference probability")
                error = abs(value - probabilities[action_index][class_index])
                max_frequency = max(max_frequency, error)
                frequency_errors += error > frequency_tolerance
                compared += 1
        for player, name in enumerate(("rangeOOP", "rangeIP")):
            if len(ref[name]) != 1326:
                raise ValueError("reference range dimensions")
            for combo, class_index in enumerate(indices):
                value = ref[name][combo]
                if not math.isfinite(value) or value < 0:
                    raise ValueError("invalid reference range")
                error = abs(value - factors[player][class_index])
                max_range = max(max_range, error)
                range_errors += error > range_tolerance
    matched = not (differences or frequency_errors or range_errors) and compared > 0
    independent = reference.get("synthetic") is False
    return dict(status="matched-scoped-frequency-check" if matched else "mismatch", sourceSha256=manifest["sourceSha256"],
                independentReference=independent, referenceEngineSha256=reference.get("engineSha256"),
                comparedComboActions=compared, frequencyMismatches=frequency_errors, rangeMismatches=range_errors,
                maxFrequencyDifference=max_frequency, maxRangeDifference=max_range,
                frequencyTolerance=frequency_tolerance, rangeTolerance=range_tolerance, structuralDifferences=differences,
                frequencyAgreementVerified=matched and independent,
                strategySemanticsCertified=False, sourceQualityStatus="not certified", admittedToProduct=False,
                note="All preserved rows compared, including zero-reach rows; any agreement is scoped to this file and hypothesis.")
