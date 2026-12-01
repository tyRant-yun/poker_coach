"""Poker-facing preflop view and external text-template comparisons.

No probabilities, EV or source quality are inferred by these operations.
"""
from __future__ import annotations


def reconstruct_preflop(summary: dict) -> dict:
    rows = summary["preflopRecords"]
    by_index = {row["index"]: row for row in rows}
    if len(by_index) != len(rows):
        raise ValueError("duplicate record index")
    stack = summary["effectiveStackSourceChips"]
    nodes = []
    paths = {}
    for row in rows:
        parent = row["parentIndex"]
        if parent is None:
            if row["kind"] != 4 or paths:
                raise ValueError("invalid root in summary")
            paths[row["index"]] = "r"
            continue
        if parent not in paths or parent not in by_index:
            raise ValueError("preflop parent missing or out of order")
        if by_index[parent]["kind"] == 4:
            path = "0"
        else:
            path = paths[parent] + "." + str(row["childIndex"])
        paths[row["index"]] = path
        kind = row["kind"]
        node = dict(row)
        node.update(path=path, pot=sum(row["contributions"]),
                    remainingStacks=[stack - amount for amount in row["contributions"][:2]],
                    actor=kind if kind in (0, 1) else None,
                    continuation="postflop-payload" if kind == 2 else "terminal" if kind == 3 else "decision",
                    probabilitiesStatus="not decoded by structural view")
        role = row.get("actionRole")
        if role == "raise":
            actor = by_index[parent]["kind"]
            label = "Raise_" + str(row["contributions"][actor])
        elif role == "limp":
            label = "Limp"
        elif role in ("call", "check"):
            label = "CheckCall"
        elif role == "fold":
            label = "Fold"
        else:
            label = None
        node["templateLabelCandidate"] = label
        nodes.append(node)
    return {"root": {"pot": summary["initialContributions"], "stack": stack},
            "effectiveStackBB": summary["effectiveStackBB"], "nodes": nodes,
            "strategySemanticsCertified": False, "actionEVStatus": "unknown"}


def compare_template(model: dict, template: dict) -> dict:
    """Report differences; never modify the template or model to obtain a pass."""
    actual = {n["path"]: n for n in model["nodes"] if n["path"] != "0"}
    declared = {n["path"]: n for n in template["preflopNodes"]}
    root_differences = []
    for key in ("pot", "stack"):
        if model["root"][key] != template["root"][key]:
            root_differences.append({"field": key, "cfr": model["root"][key], "template": template["root"][key]})
    label_differences = []
    for path in sorted(actual.keys() & declared.keys()):
        if actual[path]["templateLabelCandidate"] != declared[path]["label"]:
            label_differences.append({"path": path, "cfr": actual[path]["templateLabelCandidate"],
                                      "template": declared[path]["label"]})
    postflop_differences = []
    compared_postflop = 0
    for config in template["postflopConfigurations"]:
        path = config["nodePath"]
        if path not in actual:
            postflop_differences.append({"path": path, "reason": "configuration path absent in CFR view"})
            continue
        node = actual[path]
        if node["continuation"] != "postflop-payload":
            postflop_differences.append({"path": path, "reason": "configuration does not point to a preflop split"})
            continue
        compared_postflop += 1
        if config.get("pot") != node["pot"]:
            postflop_differences.append({"path": path, "field": "pot", "cfr": node["pot"], "template": config.get("pot")})
        remaining = min(node["remainingStacks"])
        if config.get("effectiveStacks") != remaining:
            postflop_differences.append({"path": path, "field": "remainingStack", "cfr": remaining,
                                        "template": config.get("effectiveStacks")})
    absent = sorted(declared.keys() - actual.keys())
    extra = sorted(actual.keys() - declared.keys())
    matched = not (root_differences or label_differences or postflop_differences or absent or extra)
    return {"status": "structure-matched-not-semantic-certification" if matched else "mismatch",
            "rootDifferences": root_differences, "labelDifferences": label_differences,
            "postflopDifferences": postflop_differences,
            "templatePathsAbsentInCFR": absent, "cfrPathsAbsentInTemplate": extra,
            "cfrActionPaths": len(actual), "templateActionPaths": len(declared),
            "postflopConfigurationsCompared": compared_postflop,
            "strategySemanticsCertified": False}
