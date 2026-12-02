"""Inventory every saved flop cutoff against the native continuation model."""
from collections import Counter
import hashlib
import json
from pathlib import Path
import struct

from .recovery import CfrReader
from .hand_identity import infer_pairs, validate_pairs


def verify_native(exe, entries, report):
    from .native_source_audit import fetch
    import tempfile
    by_name = {e["identity"]: e for e in entries}
    values = []
    with tempfile.TemporaryDirectory() as directory:
        request = Path(directory) / "query.json"
        for source in report["sources"]:
            example = source["cacheExamples"].get("4")
            if example is None:
                continue
            entry = by_name[source["source"]]
            if entry["sha256"] != source["sourceSha256"]:
                raise ValueError("inventory and source receipt disagree")
            qs = [dict(offset=example["nodeOffset"], hand="AhAd", rangePlayer=0),
                  dict(offset=example["nodeOffset"], hand="AsAh", rangePlayer=0)]
            native, blocked = fetch(exe, entry, qs, request)
            assert not native["hand"]["blocked"] and blocked["hand"]["blocked"]
            assert blocked["reach"]["status"] == "blocked-private-hand"
            assert all(p["rawFloat32"] == 0 for p in blocked["cache"]["planes"])
            with CfrReader(entry["source"]) as reader:
                for p, plane in enumerate(native["cache"]["planes"]):
                    pos = example["cacheOffset"] + 4 + 4*(p*1326 + native["hand"]["comboColumn"])
                    assert plane["byteOffset"] == pos
                    assert plane["rawFloat32"] == struct.unpack_from("<f", reader.data, pos)[0]
            values.append(dict(source=entry["identity"], node=native))
        entry = by_name["HU_NoRake/100bb_HU.cfr"]
        before = fetch(exe, entry, [dict(offset=74982, hand="AhAd", rangePlayer=0)], request)[0]
        assert before["childCount"] == 1
        after = fetch(exe, entry, [dict(offset=before["children"][0]["offset"], hand="AhAd", rangePlayer=0)], request)[0]
        assert after["reach"]["status"] == "candidate-player-reach"
        assert before["reach"]["point"] == after["reach"]["point"] > 0
        assert after["reach"]["factors"][-1]["origin"] == "only-legal-action"
        check = next(c for c in after["children"] if c["action"] == "check")
        unknown = fetch(exe, entry, [dict(offset=check["offset"], hand="AhAd", rangePlayer=1)], request)[0]
        assert unknown["reach"]["status"] == "unavailable-omitted-ancestor"
    return dict(schema="riverline-cfr-deeper-cache-native-check/1", caches=values,
                singleActionKnown=after["reach"], multipleActionStillUnavailable=unknown["reach"])


def classify(records, stack):
    root = records[0]
    children = {r["index"]: [] for r in records}
    for row in records[1:]:
        children[row["parent"]].append(row)
    paid = root["paid"][0]
    if root["paid"] != [paid, paid, 0] or paid >= stack:
        return "unmatched-or-exhausted-root", root["offset"]
    def deal(row):
        if row["kind"] != 2 or len(children[row["index"]]) != 1:
            raise ValueError("multiple-or-missing-deal-templates", row["offset"])
        return children[row["index"]][0]
    def street(row):
        for player in (0, 1):
            if row["kind"] != player or row["paid"] != [paid, paid, 0]:
                raise ValueError("street-entry-state", row["offset"])
            check = None
            for child in children[row["index"]]:
                if child["action"] == "check":
                    if check is not None:
                        raise ValueError("repeated-check", child["offset"])
                    check = child
                elif child["action"] == "raise":
                    if child["paid"][player] != stack:
                        raise ValueError("non-allin-attack", child["offset"])
                    replies = children[child["index"]]
                    if (len(replies) != 2 or sorted(r["action"] for r in replies) != ["call", "fold"]
                            or any(r["kind"] != 3 for r in replies)):
                        raise ValueError("nonterminal-or-extra-shove-response", child["offset"])
                else:
                    raise ValueError("unsupported-street-action", child["offset"])
            if check is None:
                raise ValueError("missing-check", row["offset"])
            row = check
        return row
    try:
        river_deal = street(deal(root))
        end = street(deal(river_deal))
        if end["kind"] != 3:
            raise ValueError("river-does-not-terminate", end["offset"])
    except ValueError as error:
        return error.args
    return "check-shove-structurally-supported", root["offset"]


def learn_deeper_identity(sources):
    # Fixed file split: leave all no-rake 200BB observations outside learning,
    # in addition to the six raked sources. Names and values are never inputs.
    heldout_name = "HU_NoRake/200bb_HU.cfr"
    training, heldout = {}, []
    for source in sources:
        for sample in source["blockerFingerprints"]:
            if not sample["allFourMasksEqual"]:
                raise ValueError("blocker planes disagree")
            if source["source"].startswith("HU_Rake/") or source["source"] == heldout_name:
                heldout.append(sample)
                continue
            key = tuple(sample["boardCodes"])
            if key in training and training[key]["zeroMaskHex"] != sample["zeroMaskHex"]:
                raise ValueError("same-board blocker fingerprints disagree")
            training[key] = sample
    mapping = infer_pairs(list(training.values()))
    seen = sorted({card for board in training for card in board})
    validation = validate_pairs(mapping, heldout)
    return dict(selection="10 non-rake-labelled sources train; no-rake200 and six raked sources held out",
                trainingUniqueBoards=len(training), trainingRawCardsSeen=seen,
                heldoutNewBoards=len({tuple(s["boardCodes"]) for s in heldout}-training.keys()),
                mapping=mapping, heldout=validation, standardCardNamesCertified=False,
                frequencyCertified=False)


def inventory(entry):
    import numpy as np
    templates, reasons = {}, Counter()
    cache_counts, mask_checks = Counter(), Counter()
    examples = {}
    fingerprints = {}
    raw_pairs = np.array([(51-hi, 51-lo) for hi in range(1, 52) for lo in range(hi)])
    masks = {}
    active = []
    nodes = cutoffs = omitted = 0
    first_unsupported = None
    def finish(stack):
        nonlocal cutoffs, first_unsupported
        if not active:
            return
        cutoffs += 1
        reason, offset = classify(active, stack)
        reasons[reason] += 1
        if reason != "check-shove-structurally-supported" and first_unsupported is None:
            first_unsupported = dict(cacheOffset=active[0]["offset"], firstUnsupportedOffset=offset, reason=reason)
        local = {r["index"]: i for i, r in enumerate(active)}
        paid = active[0]["paid"][0]
        shape = [[r["kind"], r["street"], r["children"], r["action"],
                  [r["paid"][0]-paid, r["paid"][1]-paid, r["paid"][2]],
                  local.get(r["parent"]), r["child"]] for r in active]
        key = hashlib.sha256(json.dumps([stack-paid, shape], separators=(",", ":")).encode()).hexdigest()
        if key not in templates:
            templates[key] = dict(hash=key, remainingSourceChips=stack-paid, nodes=len(active), count=0,
                                  exampleCacheOffset=active[0]["offset"], reason=reason,
                                  nonAllinAmounts=sorted({max(r["paid"][:2])-paid for r in active
                                                         if r["action"] == "raise" and max(r["paid"][:2]) < stack}))
        templates[key]["count"] += 1
        active.clear()
    with CfrReader(entry["source"]) as reader:
        if hashlib.sha256(reader.data).hexdigest() != entry["sha256"]:
            raise ValueError("source SHA mismatch")
        stack = reader.metadata["effectiveStackSourceChips"]
        for index, record in enumerate(reader.records()):
            h = record.header
            nodes += 1
            omitted += record.strategy_status == "strategy-omitted-in-this-profile"
            if record.cache_bytes:
                cache_counts[h.board_count] += 1
                if h.board_count >= 3:
                    values = np.frombuffer(reader.data, dtype="<f4", count=5304,
                                           offset=record.cache_offset+4).copy().reshape(4, 1326)
                    if not np.isfinite(values).all():
                        raise ValueError("nonfinite cached numeric data")
                    key = tuple(sorted(h.board[:h.board_count]))
                    if key not in masks:
                        masks[key] = np.isin(raw_pairs, key).any(axis=1)
                    if key not in fingerprints:
                        actual = values == 0
                        fingerprints[key] = dict(source=entry["identity"], sourceSha256=entry["sha256"],
                            nodeOffset=h.offset, cacheOffset=record.cache_offset, boardCodes=list(key),
                            zeroMaskHex=hex(sum(1 << int(i) for i in np.flatnonzero(actual[0]))),
                            allFourMasksEqual=bool(np.all(actual == actual[0])),
                            cacheBytesSha256=hashlib.sha256(reader.data[record.cache_offset:record.cache_offset+record.cache_bytes]).hexdigest())
                    mask_checks["cacheBlocksChecked"] += 1
                    mask_checks["cellsChecked"] += values.size
                    mask_checks["zeroMaskMismatches"] += int(np.count_nonzero((values == 0) != masks[key]))
                    mask_checks["outsideGlobalStackBounds"] += int(np.count_nonzero(np.abs(values) > stack))
                    if h.board_count not in examples:
                        examples[h.board_count] = dict(nodeOffset=h.offset, cacheOffset=record.cache_offset,
                            boardRaw=list(h.board[:h.board_count]), contributions=list(h.contributions),
                            zerosPerPlane=np.count_nonzero(values == 0, axis=1).tolist(),
                            minPerPlane=values.min(axis=1).tolist(), maxPerPlane=values.max(axis=1).tolist())
            if active and h.board_count <= 3:
                finish(stack)
            if h.kind == 2 and h.board_count == 3 and record.cache_bytes:
                active.append(dict(index=index, offset=h.offset, parent=None, child=None, action=None,
                                   kind=h.kind, street=3, paid=list(h.contributions), children=h.children))
            elif active:
                active.append(dict(index=index, offset=h.offset, parent=record.parent_index,
                                   child=record.child_index, action=record.action, kind=h.kind,
                                   street=h.board_count, paid=list(h.contributions), children=h.children))
        finish(stack)
    if nodes != entry["nodes"]:
        raise ValueError("node count differs from sealed recovery")
    return dict(source=entry["identity"], sourceSha256=entry["sha256"], nodes=nodes,
                flopCutoffs=cutoffs, omittedDecisions=omitted, structuralReasons=reasons,
                cacheCountsByBoardCount=cache_counts, cachedNumericChecks=mask_checks, cacheExamples=examples,
                blockerFingerprints=list(fingerprints.values()),
                firstUnsupported=first_unsupported, templates=list(templates.values()),
                caveat="structural coverage only; fees, range availability and quality are separate gates")


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--verify-native", type=Path, help="reuse inventory and read deeper caches with this executable")
    args = parser.parse_args()
    entries = json.loads(args.index.read_text(encoding="utf-8"))["files"]
    if args.verify_native:
        result = verify_native(args.verify_native, entries, json.loads(args.output.read_text(encoding="utf-8")))
        with args.output.with_suffix(".native.json").open("x", encoding="utf-8") as stream:
            json.dump(result, stream, indent=2)
            stream.write("\n")
        print(json.dumps(dict(deeperCaches=len(result["caches"]), singleActionKnown=True, multipleActionUnknown=True)))
        raise SystemExit(0)
    reports = []
    for entry in entries:
        report = inventory(entry)
        reports.append(report)
        print(json.dumps({k: v for k, v in report.items() if k not in ("templates", "blockerFingerprints")}), flush=True)
    reasons = Counter()
    for report in reports:
        reasons.update(report["structuralReasons"])
    result = dict(schema="riverline-cfr-continuation-inventory/1", sources=reports,
                  nodes=sum(r["nodes"] for r in reports), structuralReasons=reasons,
                  deeperRawIdentity=learn_deeper_identity(reports),
                  sourceFrequencyCertified=False, sourceValueSemanticsCertified=False)
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, indent=2)
        stream.write("\n")
