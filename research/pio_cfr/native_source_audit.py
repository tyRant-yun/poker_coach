"""Compare the native CFR entry point with sealed recoveries and source bytes."""
from collections import Counter
import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path
import struct
import subprocess
import tempfile

from .hand_trace import raw_pair_for_name
from .oracle import hand_class
from .recovery import CfrReader


def fetch(exe, source, queries, request_path):
    rows = []
    for start in range(0, len(queries), 64):
        batch = queries[start:start + 64]
        request_path.write_text(json.dumps(dict(expectedSha256=source["sha256"], queries=batch)), encoding="utf-8")
        proc = subprocess.run([exe, "query-cfr", source["source"], request_path], capture_output=True, check=True)
        result = json.loads(proc.stdout)
        for key in ("sha256", "bytes", "nodes", "rawU16Values", "cacheBlocks"):
            assert result[key] == source[key], (source["identity"], key)
        assert len(result["queries"]) == len(batch)
        for item in result["queries"]:
            assert item["ok"], item
            rows.append(item["node"])
    return rows


def audit(exe, index, proof, trace_file):
    classes = (proof / "class-order.log").read_text(encoding="utf-8").split("__RIVERLINE_END__")[1].split()
    hands = (proof / "hand-order.log").read_text(encoding="utf-8").split("__RIVERLINE_END__")[2].split()
    entries = json.loads(index.read_text(encoding="utf-8"))["files"]
    traces = {t["source"]: t for t in json.loads(trace_file.read_text(encoding="utf-8"))["traces"]}
    totals, identities = Counter(), []
    with tempfile.TemporaryDirectory() as temp:
        req = Path(temp) / "batch.json"
        for entry in entries:
            decoded = Path(entry["output"])
            pref = json.loads((decoded / "preflop-candidates.json").read_text(encoding="utf-8"))["nodes"]
            decisions = [n for n in pref if n["kind"] in (0, 1)]
            by_index = {n["index"]: n for n in pref}
            # Preorder yields the first flop entry and a turn skeleton before
            # later preflop exits. Only this prefix is needed for the range gate.
            with gzip.open(decoded / "nodes.jsonl.gz", "rt", encoding="utf-8") as stream:
                first = next(r for r in map(json.loads, stream) if r["header"]["boardCount"] == 3)
                omitted = next(r for r in map(json.loads, stream) if r["header"]["boardCount"] >= 4
                               and r["header"]["kind"] in (0, 1))
            ancestor = by_index[first["parentIndex"]]
            p_queries = [dict(path=list(map(int, n["path"].split("."))), hand=hands[(137*i+107) % 1326],
                              rangePlayer=n["kind"]) for i, n in enumerate(decisions)]
            ranges = [dict(offset=first["header"]["offset"], rangePlayer=p, rangeStart=s)
                      for p in (0, 1) for s in range(0, 1326, 64)]
            pages = [dict(offset=ancestor["offset"], childStart=s) for s in range(0, ancestor["children"], 32)]
            queries = p_queries + ranges + pages + [dict(offset=omitted["header"]["offset"], hand="AsAh")]
            values = fetch(exe, entry, queries, req)
            for n, q, v in zip(decisions, p_queries, values):
                col = classes.index(hand_class(q["hand"]))
                assert v["offset"] == n["offset"] and v["contributions"] == n["contributions"]
                children = sorted((c for c in pref if c["parentIndex"] == n["index"]), key=lambda c: c["childIndex"])
                assert len(children) == len(v["children"]) == n["children"]
                raw = [action[col] for action in n["strategy"]["rawU16"]]
                for i, (child, actual) in enumerate(zip(children, v["children"])):
                    assert (actual["offset"], actual["action"]) == (child["offset"], child["actionRole"])
                    assert actual["strategy"]["rawU16"] == (raw[i] if i < len(raw) else None)
                    assert actual["strategy"]["candidateNumerator"] == (raw[i] if i < len(raw) else 65535-sum(raw))
                totals["preflopDecisionMenus"] += 1
            for q, v in zip(ranges, values[len(decisions):]):
                page = v["rangePage"]
                start, player = q["rangeStart"], q["rangePlayer"]
                stop = min(start+64, 1326)
                assert page["start"] == start and page["nextStart"] == (stop if stop < 1326 else None)
                assert len(page["rows"]) == stop-start
                for j, row in enumerate(page["rows"], start):
                    assert (row["comboColumn"], row["hand"]) == (j, hands[j])
                    blocked = bool(set(raw_pair_for_name(hands[j])) & set(first["header"]["board"][:3]))
                    expected = ancestor["candidateReachFactorsByClass"][player][classes.index(hand_class(hands[j]))]
                    if blocked:
                        assert row["point"] == 0 and row["status"] == "blocked-private-hand"
                    else:
                        assert math.isclose(row["point"], expected, rel_tol=1e-14, abs_tol=0)
                        assert row["status"] == ("candidate-player-reach" if expected else "zero-player-reach-under-hypotheses")
                    totals["rangeComboWeights"] += 1
            paged = values[len(decisions)+len(ranges):-1]
            assert [c["child"] for v in paged for c in v["children"]] == list(range(ancestor["children"]))
            assert paged[-1]["nextChildStart"] is None
            if omitted["header"]["children"] == 1:
                assert values[-1]["strategyStorage"] == "single-action-no-array"
                action = values[-1]["children"][0]["strategy"]
                assert action["rawU16"] is None and action["candidateNumerator"] == 65535
                assert action["origin"] == "only-legal-action"
                assert action["candidateProbability"] == (None if values[-1]["hand"]["blocked"] else 1)
            else:
                assert values[-1]["strategyStorage"] == "omitted-in-save" and all("strategy" not in c for c in values[-1]["children"])
            totals["omittedStreetDecisions"] += 1
            if entry["identity"] in traces:
                path = traces[entry["identity"]]["selectedFlopBranch"]["path"]
                node = next(n for n in path if "vector" in n)
                cache = path[-1]
                # Verify every private column and its exact storage addresses
                # directly on the chosen flop decision in BOTH originals.
                q = [dict(offset=node["nodeOffset"], hand=h) for h in hands]
                with CfrReader(entry["source"]) as reader:
                    for j, actual in enumerate(fetch(exe, entry, q, req)):
                        h = actual["hand"]
                        assert h["comboColumn"] == j and h["candidateClassColumn"] == classes.index(hand_class(hands[j]))
                        blocked = bool(set(raw_pair_for_name(hands[j])) & set(actual["boardRaw"]))
                        assert h["blocked"] == blocked
                        raw = []
                        for child in actual["children"]:
                            st = child["strategy"]
                            if st["residual"]:
                                assert st["byteOffset"] is None and st["candidateNumerator"] == 65535-sum(raw)
                            else:
                                pos = node["nodeOffset"]+72+2*(child["child"]*1326+j)
                                assert st["byteOffset"] == pos and st["rawU16"] == struct.unpack_from("<H",reader.data,pos)[0]
                                raw.append(st["rawU16"])
                            assert (st["candidateProbability"] is None) == (blocked or not actual["candidateColumnValid"])
                        totals["flopComboMenus"] += 1
                actual = fetch(exe,entry,[dict(offset=cache["nodeOffset"],hand="AsAh")],req)[0]
                for x,y in zip(actual["cache"]["planes"],cache["cache"]["values"],strict=True):
                    assert x["byteOffset"] == y["sourceByteOffset"] and struct.pack("<f",x["rawFloat32"]).hex() == y["sourceBytesHex"]
                    totals["rawCacheSlots"] += 1
            identities.append(dict(identity=entry["identity"], sha256=entry["sha256"], nodes=entry["nodes"]))
    return dict(schema="riverline-native-cfr-open-audit/1", binarySha256=hashlib.sha256(exe.read_bytes()).hexdigest(),
                sources=identities,totalNodes=sum(e["nodes"] for e in entries),checks=totals,
                sourceFrequencyCertified=False, cacheValueUnitIdentified=False, missingStreetPolicyRecovered=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("exe","index","proof","trace","output"):
        parser.add_argument(key,type=Path)
    args = parser.parse_args()
    report = audit(args.exe,args.index,args.proof,args.trace)
    with args.output.open("x",encoding="utf-8") as stream:
        json.dump(report,stream,indent=2)
        stream.write("\n")
    print(json.dumps(report["checks"]))
