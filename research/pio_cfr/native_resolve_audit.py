"""Exercise source-bound native reconstruction, persistence, paging and failed jobs."""
import gzip
import hashlib
import json
from pathlib import Path
import struct
import subprocess
import time


def verify_inputs(exe, index, previous, output):
    """A read-path change can reuse numerical gates when every input is equal."""
    output.mkdir(exist_ok=False)
    entries = {e["identity"]: e for e in json.loads(index.read_text(encoding="utf-8"))["files"]}
    frozen = json.loads((previous / "receipt.json").read_text(encoding="utf-8"))
    rows = []
    for case in frozen["cases"]:
        entry = entries[case["source"]]
        name = f"{entry['sha256'][:12]}-{case['mode']}"
        request = json.loads((previous / f"{name}-request.json").read_text(encoding="utf-8"))
        request["limits"]["maxMemoryBytes"] = 1
        qp, folder = output / f"{name}-request.json", output / name
        qp.write_text(json.dumps(request), encoding="utf-8")
        result = subprocess.run([exe, "resolve-cfr", entry["source"], qp, folder], capture_output=True, timeout=30)
        assert result.returncode != 0 and b"budget-exceeded" in result.stderr
        assert json.loads((folder / "STATUS.json").read_text())["status"] == "failed"
        assert not (folder / "solution.bin").exists()
        actual = json.loads((folder / "input.json").read_text(encoding="utf-8"))
        expected = json.loads((previous / name / "input.json").read_text(encoding="utf-8"))
        actual["limits"]["maxMemoryBytes"] = expected["limits"]["maxMemoryBytes"]
        assert actual == expected, name
        rows.append(dict(source=case["source"], mode=case["mode"],
                         reusedQualifiedInputSha256=case["inputSha256"], everyModelFieldEqual=True))
    return dict(binarySha256=hashlib.sha256(exe.read_bytes()).hexdigest(), cases=rows,
                numericalGateReusedFrom=str(previous), reason="same generated model; read-only single-action query fix")


def run(exe, index, traces, evidence, output):
    output.mkdir(exist_ok=False)
    entries = {e["identity"]: e for e in json.loads(index.read_text(encoding="utf-8"))["files"]}
    source_traces = json.loads(traces.read_text(encoding="utf-8"))["traces"]
    results = []
    for trace in source_traces:
        entry = entries[trace["source"]]
        for mode in ("turn", "flop-cache"):
            selected = trace["selectedFlopBranch"]
            offset = (selected["storedFutureSkeleton"]["records"][0]["nodeOffset"] if mode == "turn"
                      else selected["path"][-1]["nodeOffset"])
            reference = evidence / ("product-turn-models" if mode == "turn" else "cache-units-run1") / entry["sha256"][:12]
            root = output / f"{entry['sha256'][:12]}-{mode}"
            request = dict(expectedSha256=entry["sha256"], offset=offset,
                           zeroRakeAssumed=True, templateForAllPublicCards=True,
                           limits=dict(maxIterations=4000, targetExploitability=1., maxSeconds=300, maxMemoryBytes=2**31))
            request_file = output / f"{root.name}-request.json"
            request_file.write_text(json.dumps(request), encoding="utf-8")
            with (output / f"{root.name}-process.log").open("xb") as stream:
                subprocess.run([exe, "resolve-cfr", entry["source"], request_file, root],
                               stderr=stream, stdout=stream, check=True, timeout=360)
            status = json.loads((root / "STATUS.json").read_text(encoding="utf-8"))
            spec = json.loads((root / "input.json").read_text(encoding="utf-8"))
            report = json.loads((root / "report.json").read_text(encoding="utf-8"))
            baseline = json.loads((reference / "solution.json").read_text(encoding="utf-8"))
            assert status["status"] == "complete" and report["stopReason"] == "quality-target"
            assert status["source"]["sourceSha256"] == entry["sha256"] and status["source"]["sourceOffset"] == offset
            assert status["inputSha256"] == hashlib.sha256((root / "input.json").read_bytes()).hexdigest()
            assert status["nativeSha256"] == hashlib.file_digest((root / "solution.bin").open("rb"), "sha256").hexdigest()
            expected = baseline["input"]
            for key in ("board", "pot", "stack", "treeLines", "turnBets", "riverBets", "limits", "locks"):
                assert spec[key] == expected[key], (mode, key)
            for p in (0, 1):
                assert spec["ranges"][p].keys() == expected["ranges"][p].keys()
                for h, value in spec["ranges"][p].items():
                    assert struct.pack("<f", value) == struct.pack("<f", expected["ranges"][p][h])
            assert report["privateCards"] == baseline["privateCards"]
            assert report["root"] == baseline["sampleNodes"][0]
            assert report["iterations"] == baseline["iterations"] and report["exploitability"] == baseline["exploitability"]
            for p in (0, 1):
                cards = report["privateCards"][p]
                indices = [0, len(cards)//2, len(cards)-1]
                query = dict(schemaVersion=7, nativeSha256=status["nativeSha256"], inputSha256=status["inputSha256"],
                             path=[], maxMemoryBytes=2**31, player=p, indices=indices)
                qp, page = root / f"page-{p}-query.json", root / f"page-{p}.json"
                qp.write_text(json.dumps(query), encoding="utf-8")
                subprocess.run([exe, "query-turn-page", root / "solution.bin", qp, page], check=True, timeout=30)
                rows = json.loads(page.read_text(encoding="utf-8"))["rows"]
                for i, row in zip(indices, rows, strict=True):
                    assert row["combo"] == cards[i] and row["ev"] == report["root"]["ev"][p][i]
            # Reserving a new directory makes retries explicit and preserves the
            # exact completed snapshot when the same destination is used again.
            retry = subprocess.run([exe, "resolve-cfr", entry["source"], request_file, root], capture_output=True)
            assert retry.returncode != 0 and json.loads((root / "STATUS.json").read_text()) == status
            results.append(dict(source=entry["identity"], mode=mode, sourceOffset=offset,
                                inputSha256=status["inputSha256"], nativeSha256=status["nativeSha256"],
                                halfNashConvCentibb=report["exploitability"], iterations=report["iterations"],
                                memoryBytes=report["memoryBytes"], nativeBytes=(root / "solution.bin").stat().st_size,
                                positiveCombos=[len(x) for x in report["privateCards"]], persistedRowsCompared=6))
            print(json.dumps(results[-1]), flush=True)
    entry = entries[source_traces[0]["source"]]
    failures = []
    base = json.loads((output / f"{entry['sha256'][:12]}-turn-request.json").read_text())
    for case in ("sha", "memory", "iterations", "assumptions"):
        request = json.loads(json.dumps(base))
        if case == "sha":
            request["expectedSha256"] = "0"*64
        elif case == "memory":
            request["limits"]["maxMemoryBytes"] = 1
        elif case == "iterations":
            request["limits"].update(maxIterations=1, targetExploitability=0)
        else:
            request["zeroRakeAssumed"] = False
        qp, target = output / f"failure-{case}.json", output / f"failure-{case}"
        qp.write_text(json.dumps(request), encoding="utf-8")
        proc = subprocess.run([exe, "resolve-cfr", entry["source"], qp, target], capture_output=True, timeout=30)
        assert proc.returncode != 0 and not (target / "solution.bin").exists()
        if case == "sha":
            assert not target.exists()
        else:
            assert json.loads((target / "STATUS.json").read_text())["status"] == "failed"
        failures.append(dict(case=case, error=proc.stderr.decode().strip()))
    rake = next(e for e in entries.values() if e["identity"].startswith("HU_Rake/HU_100"))
    with gzip.open(Path(rake["output"]) / "nodes.jsonl.gz", "rt", encoding="utf-8") as stream:
        offset = next(row["header"]["offset"] for row in map(json.loads, stream)
                      if row["header"]["boardCount"] == 4 and row["header"]["kind"] == 0)
    base.update(expectedSha256=rake["sha256"], offset=offset)
    qp, target = output / "failure-rake.json", output / "failure-rake"
    qp.write_text(json.dumps(base), encoding="utf-8")
    proc = subprocess.run([exe, "resolve-cfr", rake["source"], qp, target], capture_output=True, timeout=30)
    assert proc.returncode != 0 and b"fee adjustment" in proc.stderr
    failures.append(dict(case="observed-fee-adjustment", error=proc.stderr.decode().strip()))
    interrupted = output / "interrupted"
    base = json.loads((output / f"{entry['sha256'][:12]}-flop-cache-request.json").read_text())
    qp = output / "interrupted-request.json"
    qp.write_text(json.dumps(base), encoding="utf-8")
    with (output / "interrupted-process.log").open("xb") as log:
        proc = subprocess.Popen([exe, "resolve-cfr", entry["source"], qp, interrupted], stdout=log, stderr=log)
        try:
            deadline = time.monotonic()+15
            while not (interrupted / "source.json").exists():
                if proc.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError("interruption gate did not reach persisted source state")
                time.sleep(.01)
        finally:
            if proc.poll() is None:
                proc.kill()
            proc.wait(timeout=10)
    assert json.loads((interrupted / "STATUS.json").read_text())["status"] == "incomplete"
    assert not (interrupted / "solution.bin").exists()
    failures.append(dict(case="process-interruption", status="incomplete-source-retained"))
    receipt = dict(binarySha256=hashlib.sha256(exe.read_bytes()).hexdigest(), cases=results,
                   refused=failures, exactRootArraysMatched=True, sourcePolicyRecovered=False)
    with (output / "receipt.json").open("x", encoding="utf-8") as stream:
        json.dump(receipt, stream, indent=2)
        stream.write("\n")
    return receipt


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("exe", "index", "traces", "evidence", "output"):
        parser.add_argument(key, type=Path)
    parser.add_argument("--inputs-only", type=Path, help="reuse qualified models from this previous output directory")
    args = parser.parse_args()
    if args.inputs_only:
        receipt = verify_inputs(args.exe, args.index, args.inputs_only, args.output)
        with (args.output / "receipt.json").open("x", encoding="utf-8") as stream:
            json.dump(receipt, stream, indent=2)
            stream.write("\n")
        print(json.dumps(dict(models=len(receipt["cases"]), everyModelFieldEqual=True)))
    else:
        run(args.exe, args.index, args.traces, args.evidence, args.output)
