"""Exact call/fold oracles conditioned on explicitly unverified source ranges.

This creates numerical regression data, not a certification of the CFR policy.
Only no-rake-labelled sources are selected, and zero rake remains an explicit
model assumption. Other sources are withheld instead of guessing fee units.
"""
from __future__ import annotations

from fractions import Fraction
import gzip
import hashlib
import json
import math
from pathlib import Path
import struct

from .exact_equity import EquityCounts, call_vs_fold, exact_reach, rational
from .legacy import summarize
from .reconstruct import reconstruct_preflop
from .recovery import CfrReader


def raw_actions(raw):
    if any(len(row) != 169 or any(type(v) is not int or not 0 <= v <= 65535 for v in row) for row in raw):
        raise ValueError("169-class raw vectors required")
    residual = [65535 - sum(row[i] for row in raw) for i in range(169)]
    if min(residual) < 0:
        raise ValueError("preflop candidate overflow")
    return [*raw, residual]


def edge_values(table, source_classes, node, children, reach, stack, bb):
    actor = node["actor"]
    if node["contributions"][1 - actor] != stack or not node["contributions"][actor] < stack:
        raise ValueError("not facing an all-in")
    ordered = sorted(children, key=lambda child: child["childIndex"])
    if len(ordered) != 2 or {child["action"] for child in ordered} != {"call", "fold"} or any(child["kind"] != 3 for child in ordered):
        raise ValueError("only terminal call/fold accepted")
    call_index = next(i for i, child in enumerate(ordered) if child["action"] == "call")
    selected = raw_actions(node["strategy"]["rawU16"])[call_index]
    perm = [source_classes.index(c) for c in table.classes]
    own = [reach["numerators"][actor][i] for i in perm]
    opponent = [reach["numerators"][1 - actor][i] for i in perm]
    source_calls = [selected[i] for i in perm]
    masses = [own[i] * table.compatibility_mass(i, opponent) for i in range(169)]
    joint = sum(masses)
    if not joint:
        raise ValueError("zero joint reach")
    rows, node_regret = [], Fraction(0)
    for i, hand in enumerate(table.classes):
        eq = table.equity(i, opponent)
        probability = Fraction(source_calls[i], 65535)
        active = masses[i] > 0
        if eq is None:
            rows.append(dict(hand=hand, status="unavailable-zero-compatible-mass", equity=None,
                             callVsFoldSourceChips=None, recommendationAvailable=False))
            continue
        ev = call_vs_fold(eq, stack, node["contributions"][actor], node["contributions"][2])
        loss = max(ev, Fraction(0)) - probability * ev
        if active:
            node_regret += Fraction(masses[i], joint) * loss
        stability = table.decision_sign_bound(i, opponent, stack, node["contributions"][actor], node["contributions"][2])
        rows.append(dict(hand=hand, status="reachable-under-assumed-model" if active else "counterfactual-only",
                         equity=rational(eq), callVsFoldSourceChips=rational(ev), callVsFoldBB=rational(ev / bb),
                         sourceCallCandidate=rational(probability), sourceCandidateLocalRegret=rational(loss),
                         conditionalClassMass=rational(Fraction(masses[i], joint)),
                         modelBestAction="call" if ev > 0 else "fold" if ev < 0 else "indifferent",
                         rangeWeightSignBound=stability, recommendationAvailable=active and stability["signStable"]))
    return dict(rows=rows, nodeConditionalExpectedRegret=rational(node_regret),
                opponentNumerators=[str(v) for v in opponent],
                opponentCommonDenominator=str(reach["denominators"][1 - actor]),
                ownNumerators=[str(v) for v in own], ownCommonDenominator=str(reach["denominators"][actor]))


def require_evidence(table, pio, independent):
    if pio.get("synthetic") or independent.get("synthetic"):
        raise ValueError("synthetic evidence cannot qualify original numerical data")
    if pio.get("tableSha256") != table.sha256 or independent.get("tableSha256") != table.sha256:
        raise ValueError("equity evidence table identity mismatch")
    if not pio.get("passed") or pio.get("cells") != 28561 or not pio.get("independentReadPath"):
        raise ValueError("full Pio equity read-path gate missing")
    columns = pio.get("rows", [])
    if len(columns) != 169 or {row["className"] for row in columns} != set(table.classes):
        raise ValueError("complete raw Pio equity columns required")
    for column in columns:
        lines = column["raw"].splitlines()
        equities = [float(v) for v in lines[0].split()]
        masses = [float(v) for v in lines[1].split()]
        if len(equities) != 169 or len(masses) != 169:
            raise ValueError("Pio preflop response dimensions")
        j = table.classes.index(column["className"])
        weights = [int(k == j) for k in range(169)]
        for i in range(169):
            if not math.isfinite(equities[i]) or abs(equities[i] - float(table.equity(i, weights))) > 1e-6:
                raise ValueError("raw Pio equity response mismatch")
            if not math.isfinite(masses[i]) or abs(masses[i] - table.compatible[i * 169 + j]) > 1e-4:
                raise ValueError("raw Pio compatibility response mismatch")
    if independent.get("status") != "passed" or not independent.get("independentAlgorithm") or independent.get("selectedCells", 0) < 12:
        raise ValueError("independent exact enumeration gate missing")
    if not independent.get("rows") or not all(row["actual"] == row["expected"] for row in independent["rows"]):
        raise ValueError("independent integer outcome mismatch")
    if len(independent["rows"]) != independent["selectedCells"]:
        raise ValueError("independent enumeration coverage mismatch")
    for row in independent["rows"]:
        i, j = table.classes.index(row["hero"]), table.classes.index(row["villain"])
        from .exact_equity import BOARDS_PER_PAIR
        expected = dict(wins=table.counts[j * 169 + i], ties=table.ties[i * 169 + j],
                        losses=table.counts[i * 169 + j], boards=table.compatible[i * 169 + j] * BOARDS_PER_PAIR)
        if row["actual"] != expected:
            raise ValueError("independent outcomes do not match this table")


def build_dataset(index_path, table, output, pio_evidence, independent_evidence):
    output = Path(output)
    require_evidence(table, pio_evidence, independent_evidence)
    output.mkdir(parents=True, exist_ok=False)
    (output / "STATUS.json").write_text('{"status":"incomplete"}\n', encoding="utf-8")
    index = json.loads(Path(index_path).read_text(encoding="utf-8"))
    cases, withheld, source_receipts = [], [], []
    with gzip.open(output / "cases.jsonl.gz", "wt", encoding="utf-8", compresslevel=6) as stream:
        for entry in index["files"]:
            bundle = Path(entry["output"])
            manifest = json.loads((bundle / "manifest.json").read_text(encoding="utf-8"))
            source = Path(entry["source"])
            with CfrReader(source) as reader:
                digest = hashlib.sha256(reader.data).hexdigest()
                if digest != entry["sha256"] or digest != manifest["sourceSha256"]:
                    raise ValueError("original CFR identity mismatch")
                if not all(v == 1 for row in reader.root_ranges() for v in row):
                    raise ValueError("nonuniform root ranges are not qualified")
                # Fresh source traversal, independent of mutable candidate JSON.
                summary = summarize(reader.data)
                model = reconstruct_preflop(summary)
                for node in model["nodes"]:
                    if node["kind"] not in (0, 1):
                        continue
                    count = node["strategyBytes"] // 2
                    flat = struct.unpack_from(f"<{count}H", reader.data, node["strategyOffset"])
                    node["strategy"] = dict(rawU16=[list(flat[i:i + 169]) for i in range(0, len(flat), 169)])
                reach = exact_reach(model)
                stack, bb = summary["effectiveStackSourceChips"], summary["bigBlindSourceChips"]
                generated = 0
                for node in model["nodes"]:
                    if node["kind"] not in (0, 1):
                        continue
                    children = [child for child in model["nodes"] if child["parentIndex"] == node["index"]]
                    actor = node["actor"]
                    if node["contributions"][1 - actor] != stack or node["contributions"][actor] >= stack or {c["action"] for c in children} != {"call", "fold"}:
                        continue
                    if entry["identity"].startswith("HU_Rake/"):
                        withheld.append(dict(source=entry["identity"], path=node["path"], offset=node["offset"], reason="rake-contract-and-units-unverified"))
                        continue
                    values = edge_values(table, manifest["candidateClassOrder"], node, children, reach[node["index"]], stack, bb)
                    case = dict(schema="riverline-exact-terminal-assumption/1", source=entry["identity"],
                                sourceSha256=digest, sourceNodeOffset=node["offset"], publicPath=node["path"],
                                actor=actor, cumulativeContributions=node["contributions"], effectiveStackSourceChips=stack,
                                bigBlindSourceChips=bb, callIncrementSourceChips=stack - node["contributions"][actor],
                                feeAssumption=dict(rakeSourceChips=0, status="explicit-model-assumption-from-no-rake-label"),
                                classOrder=table.classes, equityTableSha256=table.sha256,
                                sourcePolicyHypothesis="current169-class labels; action-majoru16/65535; last action residual",
                                sourcePolicyQualification="unverified", payoffOrigin="decision-point incremental relative to folding=0",
                                numericalQualification="exact-given-explicit-input-assumptions", admittedToProduct=False,
                                **values)
                    stream.write(json.dumps(case, separators=(",", ":")) + "\n")
                    marginal = sorted((row for row in case["rows"] if row["recommendationAvailable"]), key=lambda row: abs(row["callVsFoldBB"]["approximate"]))[:4]
                    cases.append(dict(source=entry["identity"], path=node["path"], offset=node["offset"],
                                      nodeConditionalExpectedRegret=case["nodeConditionalExpectedRegret"], marginalRows=marginal))
                    generated += 1
                source_receipts.append(dict(source=entry["identity"], sourceSha256=digest, sourceNodes=summary["nodeCount"], cases=generated))
    report = dict(schema="riverline-terminal-dataset-acceptance/1", status="pending-conditioned-range-engine-check",
                  cases=len(cases), handRows=len(cases) * 169, withheldNodes=withheld, sources=source_receipts,
                  equityTableSha256=table.sha256, pioMatrixCells=pio_evidence["cells"],
                  pioMaxEquityError=pio_evidence["maxEquityError"], independentEnumeratedCells=independent_evidence["selectedCells"],
                  independentUnweightedBoards=independent_evidence["unweightedBoardsEnumerated"],
                  sourceFrequencyCertified=False, sourceEquilibriumCertified=False, originalCfrFullyQualified=False,
                  allowedUses=["given-range solver numerical regression", "terminal bot decision experiments with explicit range assumptions"],
                  disallowedUses=["certified source policy", "unqualified production scoring", "sum of local gaps as whole-hand loss"],
                  fullCfrEVRecovery=False, admittedToProduct=False)
    (output / "acceptance.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    (output / "marginal-nodes.json").write_text(json.dumps(cases, indent=2) + "\n", encoding="utf-8")
    (output / "STATUS.json").write_text(json.dumps(dict(status="completed", acceptance="acceptance.json")) + "\n", encoding="utf-8")
    return report
