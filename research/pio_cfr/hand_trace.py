"""Trace one named-hand hypothesis to original bytes and conditional payoffs."""
from fractions import Fraction
import gzip
import hashlib
import json
from pathlib import Path
import struct

from .exact_equity import EquityCounts, call_vs_fold, exact_reach, rational
from .frequency_audit import terminal_nodes
from .hand_identity import collect_source, learn_identity
from .legacy import read_header, record_payload, summarize
from .oracle import hand_class
from .reconstruct import reconstruct_preflop
from .recovery import CfrReader

CARDS = [r + s for r in "23456789TJQKA" for s in "cdhs"]


def raw_pair_for_name(hand):
    if len(hand) != 4 or hand[:2] not in CARDS or hand[2:] not in CARDS or hand[:2] == hand[2:]:
        raise ValueError("two distinct standard cards required")
    return sorted((51 - CARDS.index(hand[:2]), 51 - CARDS.index(hand[2:])))


def locate_pair(identity, pair):
    columns = [c["column"] for c in identity["mapping"]["columns"] if pair in c["candidates"]]
    return dict(rawCodes=pair, possibleColumns=columns,
                status="unique-source-column" if len(columns) == 1 and
                len(identity["mapping"]["columns"][columns[0]]["candidates"]) == 1 else "identity-ambiguous")


def interpret_values(values, *, blocked=False, denominator=65535):
    if any(type(v) is not int or not 0 <= v <= denominator for v in values):
        raise ValueError("invalid stored probability integers")
    numbers = [*values, denominator - sum(values)]
    valid = all(0 <= v <= denominator for v in numbers)
    return dict(rawNumerators=numbers, status="blocked-private-cards" if blocked else
                "invalid-under-hypothesis" if not valid else "unverified-candidate",
                probabilities=[rational(Fraction(v, denominator)) for v in numbers] if valid and not blocked else None)


def action_vector(reader, offset, column, menu, raw_pair):
    h = read_header(reader.data, offset, reader.metadata["effectiveStackSourceChips"])
    if h.kind not in (0, 1) or not 0 <= column < h.hands:
        raise ValueError("requested strategy column outside a decision")
    blocked = bool(set(raw_pair).intersection(h.board[:h.board_count]))
    if h.board_count >= 4:
        return dict(status="strategy-omitted-in-this-profile", actions=None)
    payload = record_payload(reader.data, h)
    strategy_offset, strategy_bytes = payload[1:3]
    flat = struct.unpack_from(f"<{strategy_bytes // 2}H", reader.data, strategy_offset) if strategy_bytes else ()
    stored = [flat[a * h.hands + column] for a in range(h.children - 1)]
    result = interpret_values(stored, blocked=blocked)
    if {m["childIndex"] for m in menu} != set(range(h.children)):
        raise ValueError("incomplete action menu")
    ordered = sorted(menu, key=lambda m: m["childIndex"])
    actions = []
    for a, child in enumerate(ordered):
        byte_offset = strategy_offset + 2 * (a * h.hands + column) if a < h.children - 1 else None
        actions.append(dict(childIndex=a, action=child["action"], contributions=child["contributions"],
                            rawNumerator=result["rawNumerators"][a], sourceByteOffset=byte_offset,
                            sourceBytesHex=reader.data[byte_offset:byte_offset + 2].hex() if byte_offset is not None else None,
                            residual=a == h.children - 1,
                            candidateProbability=result["probabilities"][a] if result["probabilities"] else None))
    overflow = sum(sum(flat[a * h.hands + i] for a in range(h.children - 1)) > 65535 for i in range(h.hands))
    return dict(status=result["status"], actions=actions, globalOverflowColumns=overflow,
                column=column, rawDenominatorHypothesis=65535, rawPairNameTranslationCertified=False)


def cache_values(reader, offset, column, *, blocked=False):
    h = read_header(reader.data, offset)
    payload = record_payload(reader.data, h)
    cache_offset, cache_bytes = payload[3:5]
    if not cache_bytes:
        return dict(status="no-stored-cache", values=None)
    values = []
    for plane in range(4):
        where = cache_offset + 4 + (plane * 1326 + column) * 4
        values.append(dict(plane=plane, sourceByteOffset=where, sourceBytesHex=reader.data[where:where + 4].hex(),
                           rawFloat32=struct.unpack_from("<f", reader.data, where)[0]))
    return dict(status="blocked-private-cards" if blocked else "unidentified-cache-values", values=values,
                actionEVRecovered=False, unitsAndOrigin="unknown")


def future_skeleton(reader, cache_offset, pair):
    """First stored child chain only; never a reconstructed full runout policy."""
    parent = read_header(reader.data, cache_offset)
    cursor = record_payload(reader.data, parent)[0]
    records = []
    for _ in range(8):
        h = read_header(reader.data, cursor)
        payload = record_payload(reader.data, h)
        board = list(h.board[:h.board_count])
        records.append(dict(nodeOffset=cursor, kind=h.kind, boardCodes=board,
                            boardNameHypothesis=[CARDS[51 - code] for code in board],
                            privateHandBlocked=bool(set(pair).intersection(board)),
                            children=h.children, strategyBytes=payload[2],
                            strategyStatus=payload[-1], probabilities=None))
        if not h.children:
            break
        cursor = payload[0]
    return dict(records=records, meaning="first saved child chain, not the actual future of this private hand",
                sourceFuturePolicyRecovered=False)


def trace_source(entry, collected, identity, table, hand, hero=1, *, suit_lookup=None):
    pair = raw_pair_for_name(hand)
    if suit_lookup is None:
        location = locate_pair(identity, pair)
    else:
        record = suit_lookup[tuple(pair)]
        location = dict(rawCodes=pair, possibleColumns=[record["column"]],
                        status="unique-source-column" if record["evidence"] == "blocker-unique"
                        else "suit-supported-source-column", method=record["evidence"])
    label = hand_class(hand)
    class_column = table.classes.index(label)
    with CfrReader(entry["source"]) as reader:
        if hashlib.sha256(reader.data).hexdigest() != entry["sha256"]:
            raise ValueError("source changed while tracing")
        model = reconstruct_preflop(summarize(reader.data))
        for node in model["nodes"]:
            if node["kind"] in (0, 1):
                count = node["strategyBytes"] // 2
                flat = struct.unpack_from(f"<{count}H", reader.data, node["strategyOffset"])
                node["strategy"] = dict(rawU16=[list(flat[i:i + 169]) for i in range(0, count, 169)])
        reach = exact_reach(model)
        preflop, caches, terminals = [], [], []
        stack, bb = model["root"]["stack"], model["root"]["pot"][0]
        for node in model["nodes"]:
            if node["kind"] in (0, 1):
                menu = [dict(childIndex=n["childIndex"], action=n["action"], contributions=n["contributions"])
                        for n in model["nodes"] if n["parentIndex"] == node["index"]]
                factors = reach[node["index"]]
                if node["actor"] == hero:
                    preflop.append(dict(publicPath=node["path"], nodeOffset=node["offset"], actor=node["actor"],
                        contributions=node["contributions"], candidateClassColumn=class_column,
                        ownClassReachFactor=rational(Fraction(factors["numerators"][hero][class_column], factors["denominators"][hero])),
                        vector=action_vector(reader, node["offset"], class_column, menu, pair)))
            elif node["kind"] == 2:
                caches.append(dict(publicPath=node["path"], nodeOffset=node["offset"], candidateClassColumn=class_column,
                                   cache=cache_values(reader, node["offset"], class_column)))
        for node, children in terminal_nodes(model):
            actor = node["actor"]
            if actor != hero:
                continue
            factors = reach[node["index"]]
            opponent = factors["numerators"][1 - actor]
            equity = table.equity(class_column, opponent)
            if equity is None:
                terminals.append(dict(publicPath=node["path"], status="unavailable-zero-compatible-mass"))
                continue
            ev = call_vs_fold(equity, stack, node["contributions"][actor], node["contributions"][2])
            terminals.append(dict(publicPath=node["path"], nodeOffset=node["offset"], actor=actor,
                equity=rational(equity), callVsFoldBB=rational(ev / bb),
                ownClassPointReachPositive=factors["numerators"][actor][class_column] > 0,
                foldOrigin="decision incremental fold=0, model convention, not recovered Pio EV",
                bestActionUnderAssumptions="call" if ev > 0 else "fold" if ev < 0 else "indifferent",
                assumption="zero rake; current169 mapping and decoded opponent reach factors", sourceEVRecovered=False))
        flop = None
        if location["status"] in ("unique-source-column", "suit-supported-source-column"):
            combo_column = location["possibleColumns"][0]
            sample = next((s for s in collected["samples"] if not set(pair).intersection(s["boardCodes"])), None)
            if sample:
                path = []
                for step, node in enumerate(sample["flopPath"]):
                    item = dict(nodeOffset=node["nodeOffset"], kind=node["kind"], contributions=node["contributions"],
                                actionFromParent=node["action"], childIndex=node["childIndex"],
                                publicActionToNext=sample["flopPath"][step + 1]["action"] if step + 1 < len(sample["flopPath"]) else None)
                    if node["kind"] == hero:
                        item["vector"] = action_vector(reader, node["nodeOffset"], combo_column, node["actionMenu"], pair)
                    elif node["kind"] in (0, 1):
                        item["strategyStatus"] = "opponent-private-policy-not-part-of-hero-hand-trace"
                    else:
                        item["cache"] = cache_values(reader, node["nodeOffset"], combo_column)
                    path.append(item)
                prefix = []
                by_index = {n["index"]: n for n in model["nodes"]}
                raw_prefix = collected["preflopPrefix"]
                for node, child in zip(raw_prefix, raw_prefix[1:]):
                    item = dict(actor=node["kind"], nodeOffset=node["nodeOffset"], contributions=node["contributions"],
                                publicActionToNext=child["action"], chosenChildIndex=child["childIndex"])
                    if node["kind"] == hero:
                        current = by_index[node["index"]]
                        item["heroVectorReferencePublicPath"] = current["path"]
                    prefix.append(item)
                flop = dict(rawBoardCodes=sample["boardCodes"],
                            boardNameHypothesis=[CARDS[51 - code] for code in sample["boardCodes"]],
                            comboColumn=combo_column, preflopPublicPrefix=prefix, path=path,
                            storedFutureSkeleton=future_skeleton(reader, sample["nodeOffset"], pair),
                            scope="a different public branch from terminal examples; not one realized hand history")
    return dict(schema="riverline-single-hand-evidence/1", source=entry["identity"], sourceSha256=entry["sha256"],
                hero=hero, heroPosition="SB/IP" if hero == 1 else "BB/OOP", opponentPrivatePolicyIncluded=False,
                namedHandHypothesis=hand, identity=location, handClassHypothesis=label,
                candidateClassColumn=class_column, preflop169OrderCertified=False, standardCardNamesCertified=False,
                preflopDecisions=preflop, preflopCacheValues=caches, terminalModelExamples=terminals,
                selectedFlopBranch=flop, sourceFrequencyCertified=False, admittedToProduct=False)


def run(index_path, table, hand_order, output, hand="AsAd"):
    output = Path(output)
    output.mkdir(parents=True, exist_ok=False)
    (output / "STATUS.json").write_text('{"status":"incomplete"}\n', encoding="utf-8")
    entries = json.loads(Path(index_path).read_text(encoding="utf-8"))["files"]
    plan = dict(selection="first preflop split subtree, first cache per distinct flop board",
                training="11 sources outside HU_Rake/", heldout="6 HU_Rake/ sources",
                learningInputs="raw boards and cache zero masks; no UPI or strategy optimality", hand=hand,
                traceSources=["100bb_25x_Limp.cfr", "HU_NoRake/100bb_HU.cfr"])
    plan["fixedHero"] = "1 = SB/IP throughout; alternative public branches are separate examples"
    (output / "selection-plan.json").write_text(json.dumps(plan, indent=2) + "\n", encoding="utf-8")
    collected = [collect_source(entry) for entry in entries]
    identity = learn_identity(collected)
    # Names enter only AFTER raw-code inference. An ambiguous pair is not filled
    # with the current UPI label, even when that label happens to be a candidate.
    checked = unique_matches = 0
    for column, named in zip(identity["mapping"]["columns"], hand_order):
        pair = raw_pair_for_name(named)
        checked += pair in column["candidates"]
        unique_matches += column["status"] == "unique-code-pair" and pair == column["candidates"][0]
    identity["postLearningUPICrossCheck"] = dict(candidateCompatibleColumns=checked,
        uniqueCodePairColumnsMatchingNameTranslation=unique_matches,
        caveat="corroborates proposed translation; blocker equations alone do not anchor rank or suit names")
    with gzip.open(output / "blocker-samples.jsonl.gz", "wt", encoding="utf-8") as stream:
        for source in collected:
            stream.write(json.dumps(source, separators=(",", ":")) + "\n")
    (output / "private-card-map.json").write_text(json.dumps(identity, indent=2) + "\n", encoding="utf-8")
    if identity["status"] != "consistent-partial-code-pair-identification":
        (output / "STATUS.json").write_text('{"status":"fingerprint-hypothesis-failed"}\n', encoding="utf-8")
        return identity, []
    traces = [trace_source(entry, source, identity, table, hand) for entry, source in zip(entries, collected)
              if entry["identity"] in plan["traceSources"]]
    from .postflop_balance import audit_postflop
    postflop = audit_postflop(entries, collected, table.classes, hand_order)
    (output / "postflop-balance.json").write_text(json.dumps(postflop, indent=2) + "\n", encoding="utf-8")
    (output / "single-hand-traces.json").write_text(json.dumps(traces, indent=2) + "\n", encoding="utf-8")
    (output / "STATUS.json").write_text(json.dumps(dict(status="completed-partial-identity-policy-unverified")) + "\n", encoding="utf-8")
    return identity, traces


def main():
    import argparse
    import sys
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path)
    parser.add_argument("--table", type=Path, required=True)
    parser.add_argument("--class-order-log", type=Path, required=True)
    parser.add_argument("--hand-order-log", type=Path, required=True)
    parser.add_argument("--hand", default="AsAd")
    parser.add_argument("--column-map", type=Path,
                        help="query both 100BB sources using a previously validated full suit/blocker mapping")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        raw_pair_for_name(args.hand)
        classes = args.class_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[1].split()
        hands = args.hand_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[2].split()
        table = EquityCounts(args.table, classes, hands)
        if args.column_map:
            report = json.loads(args.column_map.read_text(encoding="utf-8"))
            entries = json.loads(args.index.read_text(encoding="utf-8"))["files"]
            if (report["schema"] != "riverline-cfr-suit-identity/1"
                    or report["sourceHashes"] != {e["identity"]: e["sha256"] for e in entries}
                    or len(report["columns"]) != len(hands)):
                raise ValueError("column map does not cover the indexed sources")
            lookup = {}
            for i, (row, name) in enumerate(zip(report["columns"], hands)):
                if (row["column"] != i or name != row["upiName"] or row["rawPair"] != raw_pair_for_name(name)
                        or row["evidence"] not in ("blocker-unique", "blocker-and-suit-similarity")):
                    raise ValueError("incomplete or inconsistent qualified hand lookup")
                lookup[tuple(row["rawPair"])] = row
            if len(lookup) != 1326:
                raise ValueError("hand lookup is not bijective")
            selected = [e for e in entries if e["identity"] in ("100bb_25x_Limp.cfr", "HU_NoRake/100bb_HU.cfr")]
            if len(selected) != 2:
                raise ValueError("two 100BB trace sources required")
            traces = [trace_source(e, collect_source(e), None, table, args.hand, suit_lookup=lookup) for e in selected]
            with args.output.open("x", encoding="utf-8") as stream:
                json.dump(dict(columnMapSha256=hashlib.sha256(args.column_map.read_bytes()).hexdigest(),
                               traces=traces), stream, indent=2)
                stream.write("\n")
            print(json.dumps(dict(hand=args.hand, column=lookup[tuple(raw_pair_for_name(args.hand))]["column"],
                                  traceSources=len(traces))))
            return 0
        identity, traces = run(args.index, table, hands, args.output, args.hand)
        print(json.dumps(dict(status=identity["status"], uniquelyIdentified=identity["mapping"]["uniquelyIdentified"],
            ambiguous=identity["mapping"]["ambiguous"], holdout=identity["heldout"], traceSources=len(traces))))
        return 0 if identity["status"] == "consistent-partial-code-pair-identification" else 1
    except (ValueError, OSError, KeyError, IndexError, TypeError) as error:
        print(json.dumps(dict(ok=False, error=str(error))), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
