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
    args = parser.parse_args()
    try:
        if args.output and args.output.resolve() in {
                p.resolve() for p in (args.path, getattr(args, "template", None),
                                      getattr(args, "hand_order_log", None)) if p is not None}:
            raise ValueError("output must not overwrite an input")
        if args.command == "catalog":
            from .catalog import scan_archive
            result = scan_archive(args.path)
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
    except (DecodeError, OSError, ValueError, ImportError, BadZipFile, KeyError, TypeError) as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 1 if result.get("status") in ("failed", "mismatch") else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
