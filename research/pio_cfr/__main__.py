"""CLI: python -m research.pio_cfr catalog|inspect ..."""
import argparse
import hashlib
import json
import mmap
from pathlib import Path
import sys
from zipfile import BadZipFile

from .legacy import DecodeError, summarize


def main():
    parser = argparse.ArgumentParser(description="Read-only legacy HU CFR research tools")
    commands = parser.add_subparsers(dest="command", required=True)
    catalog = commands.add_parser("catalog", help="archive members, headers and text templates only")
    catalog.add_argument("path", type=Path)
    catalog.add_argument("--output", type=Path)
    inspect = commands.add_parser("inspect", help="strict sequential structural and ledger inspection")
    inspect.add_argument("path", type=Path)
    inspect.add_argument("--output", type=Path)
    inspect.add_argument("--max-nodes", type=int, default=5_000_000)
    compare = commands.add_parser("compare-template", help="preflop poker view vs a text template")
    compare.add_argument("path", type=Path, help="previous inspect JSON")
    compare.add_argument("template", type=Path)
    compare.add_argument("--output", type=Path)
    rules = commands.add_parser("verify-rules", help="PokerKit0.7.8 independent public preflop gate")
    rules.add_argument("path", type=Path, help="previous inspect JSON")
    rules.add_argument("--output", type=Path)
    probe = commands.add_parser("probe-numerics", help="numeric hypotheses, requires existing NumPy")
    probe.add_argument("path", type=Path)
    probe.add_argument("--hand-order-log", type=Path, required=True)
    probe.add_argument("--output", type=Path)
    recover = commands.add_parser("recover", help="all nodes and source-backed raw data; unverified candidates")
    recover.add_argument("path", type=Path)
    recover.add_argument("--class-order-log", type=Path, required=True)
    recover.add_argument("--output", type=Path, required=True, help="new directory; must not exist")
    upi = commands.add_parser("upi-export", help="read-only real-engine preflop reference; no solve/rebuild")
    upi.add_argument("path", type=Path)
    upi.add_argument("--engine", type=Path, required=True)
    upi.add_argument("--output", type=Path, required=True, help="new JSON; must not exist")
    oracle = commands.add_parser("compare-upi", help="same-source frequency/order/range comparison")
    oracle.add_argument("path", type=Path, help="recovered bundle directory")
    oracle.add_argument("reference", type=Path, help="real UPI export JSON")
    oracle.add_argument("--output", type=Path)
    terminal = commands.add_parser("terminal-dataset", help="exact all-in regression data under explicit candidate-range assumptions")
    terminal.add_argument("path", type=Path, help="full recovery receipt JSON")
    terminal.add_argument("--table", type=Path, required=True)
    terminal.add_argument("--class-order-log", type=Path, required=True)
    terminal.add_argument("--hand-order-log", type=Path, required=True)
    terminal.add_argument("--pio-evidence", type=Path, required=True)
    terminal.add_argument("--enumeration-evidence", type=Path, required=True)
    terminal.add_argument("--output", type=Path, required=True, help="new directory")
    verify_terminal = commands.add_parser("verify-terminal", help="read-only exact terminal dataset qualification check")
    verify_terminal.add_argument("path", type=Path)
    verify_terminal.add_argument("--table", type=Path, required=True)
    verify_terminal.add_argument("--class-order-log", type=Path, required=True)
    verify_terminal.add_argument("--hand-order-log", type=Path, required=True)
    verify_terminal.add_argument("--pio-evidence", type=Path, required=True)
    verify_terminal.add_argument("--enumeration-evidence", type=Path, required=True)
    verify_terminal.add_argument("--mixed-evidence", type=Path, required=True)
    verify_terminal.set_defaults(output=None)
    args = parser.parse_args()
    try:
        if args.command == "compare-upi" and args.output and args.output.resolve() in {
                (args.path / name).resolve() for name in ("manifest.json", "preflop-candidates.json")}:
            raise ValueError("output must not overwrite bundle inputs")
        if args.output and args.output.resolve() in {
                p.resolve() for p in (args.path, getattr(args, "template", None),
                                      getattr(args, "hand_order_log", None), getattr(args, "reference", None)) if p is not None}:
            raise ValueError("output must not overwrite an input")
        if args.command in ("terminal-dataset", "verify-terminal"):
            from .exact_equity import EquityCounts
            from .edge_dataset import build_dataset
            classes = args.class_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[1].split()
            hands = args.hand_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")[2].split()
            table = EquityCounts(args.table, classes, hands)
            pio = json.loads(args.pio_evidence.read_text(encoding="utf-8"))
            independent = json.loads(args.enumeration_evidence.read_text(encoding="utf-8"))
            if args.command == "verify-terminal":
                from .terminal_validation import qualify_dataset, verify_seal
                verify_seal(args.path)
                result = qualify_dataset(args.path, table, pio, independent,
                                         json.loads(args.mixed_evidence.read_text(encoding="utf-8")), write=False)
                print(json.dumps(dict(status=result["status"], cases=result["exactCases"],
                                      handRows=result["exactHandRows"],
                                      directMixedApiPassed=result["directMixedApiCasesPassedBothScales"],
                                      directMixedApiTotal=result["directMixedApiCasesTotal"], sourceFrequencyCertified=False)))
                return 0
            result = build_dataset(args.path, table, args.output, pio, independent)
            print(json.dumps(dict(output=str(args.output.resolve()), status=result["status"],
                                  cases=result["cases"], handRows=result["handRows"], sourceFrequencyCertified=False)))
            return 0
        if args.command == "catalog":
            from .catalog import scan_archive
            result = scan_archive(args.path)
        elif args.command == "compare-upi":
            from .oracle import compare_upi
            manifest = json.loads((args.path / "manifest.json").read_text(encoding="utf-8"))
            model = json.loads((args.path / "preflop-candidates.json").read_text(encoding="utf-8"))
            reference = json.loads(args.reference.read_text(encoding="utf-8"))
            result = compare_upi(manifest, model, reference)
        elif args.command == "recover":
            from .recovery import recover_file
            blocks = args.class_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")
            if len(blocks) < 2:
                raise ValueError("class order UPI log missing block1")
            result = recover_file(args.path, args.output, blocks[1].split())
            print(json.dumps(dict(output=str(args.output.resolve()), nodes=result["nodes"],
                                  status=result["status"], strategySemanticsCertified=False)))
            return 0
        elif args.command == "upi-export":
            from .upi import UpiError, UpiSession, export_preflop
            if args.output.exists():
                raise ValueError("UPI export output already exists")
            session = None
            try:
                with UpiSession([str(args.engine.resolve())], cwd=args.engine.resolve().parent) as session:
                    result = export_preflop(session, args.path)
            except UpiError as error:
                result = dict(status="upi-export-failed", error=str(error), strategySemanticsCertified=False)
            result["transcript"] = session.transcript if session else []
            with args.engine.open("rb") as engine:
                result["engineSha256"] = hashlib.file_digest(engine, "sha256").hexdigest()
            args.output.parent.mkdir(parents=True, exist_ok=True)
            with args.output.open("x", encoding="utf-8") as output:
                output.write(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
            print(json.dumps(dict(output=str(args.output.resolve()), status=result["status"])))
            return 0 if result["status"].startswith("exported-") else 2
        elif args.command == "probe-numerics":
            from .probe import probe_file
            blocks = args.hand_order_log.read_text(encoding="utf-8").split("__RIVERLINE_END__")
            if len(blocks) < 3:
                raise ValueError("UPI log lacks show_hand_order block2")
            result = probe_file(args.path, blocks[2].split())
        elif args.command == "verify-rules":
            from .reconstruct import reconstruct_preflop
            from .rules_gate import load_replay, verify_model
            summary = json.loads(args.path.read_text(encoding="utf-8"))
            result = verify_model(reconstruct_preflop(summary), load_replay())
        elif args.command == "compare-template":
            from .catalog import parse_template
            from .reconstruct import reconstruct_preflop, compare_template
            summary = json.loads(args.path.read_text(encoding="utf-8"))
            template = parse_template(args.template.read_text(encoding="utf-8-sig"))
            result = compare_template(reconstruct_preflop(summary), template)
        else:
            with args.path.open("rb") as source:
                digest = hashlib.file_digest(source, "sha256").hexdigest()
                source.seek(0)
                if not args.path.stat().st_size:
                    raise DecodeError(0, "empty file")
                with mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as data:
                    result = summarize(data, max_nodes=args.max_nodes)
            result.update(sourcePath=str(args.path.resolve()), sourceSha256=digest)
        if args.output:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(json.dumps({"output": str(args.output.resolve()),
                              "nodeCount": result.get("nodeCount"),
                              "status": result.get("status", "completed-without-semantic-certification"),
                              "strategySemanticsCertified": False}, ensure_ascii=False))
        else:
            print(json.dumps(result, ensure_ascii=False, indent=2))
    except (DecodeError, OSError, ValueError, ImportError, BadZipFile, KeyError, TypeError, IndexError) as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 1 if result.get("status") in ("failed", "mismatch") else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
