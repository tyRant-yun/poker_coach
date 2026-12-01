"""Read-only cataloguing of the observed Pio text-template/ZIP format.

Templates are evidence, never executable instructions.  This module does not
decode CFR bodies or assert that a template belongs to a particular CFR file.
"""

from __future__ import annotations

import math
import re
from pathlib import Path
from zipfile import ZipFile


_PATH = re.compile(r"0(?:\.(?:0|[1-9][0-9]*))+")
_INTEGER = re.compile(r"(?:0|[1-9][0-9]*)")
_MAX_TEMPLATE_BYTES = 512 * 1024


def _path(value: str, line: int) -> str:
    if not _PATH.fullmatch(value):
        raise ValueError(f"line {line}: invalid preflop node path {value!r}")
    return value


def _integers(value: str, line: int, count: int) -> list[int]:
    words = value.split()
    if len(words) != count or any(not _INTEGER.fullmatch(w) for w in words):
        raise ValueError(f"line {line}: expected {count} nonnegative integer(s)")
    return [int(word) for word in words]


def parse_template(text: str) -> dict:
    """Parse the observed hash-delimited template, retaining every input line.

    ``root`` belongs only to PreflopConfiguration. ``sections`` keeps ordered
    raw key/value entries (including unknown fields and duplicate keys).
    ``rawMetadata`` preserves blank/unrecognised lines too. Node labels remain
    opaque: CheckCall is deliberately not translated into a poker action.
    Invalid/duplicate paths and missing parents raise ValueError with a line.
    The root pot's three positions have no inferred player/blind semantics.
    """
    if not isinstance(text, str):
        raise TypeError("template must be text")
    root = {"ranges": {}}
    nodes: list[dict] = []
    sections: list[dict] = []
    raw: list[dict] = []
    postflop: list[dict] = []
    current: dict | None = None
    current_post: dict | None = None
    seen_root = False
    root_fields: set[str] = set()
    node_paths: set[str] = set()

    def section(name: str, line: int) -> None:
        nonlocal current
        if current is not None:
            current["endLine"] = line - 1
        current = {"name": name, "startLine": line, "endLine": line, "entries": []}
        sections.append(current)

    lines = text.removeprefix("\ufeff").splitlines()
    for number, original in enumerate(lines, 1):
        stripped = original.strip()
        if stripped.startswith("#"):
            pieces = stripped[1:].split("#", 1)
            key = pieces[0]
            value = pieces[1] if len(pieces) == 2 else None
            if value is None:
                if key == "PreflopConfiguration":
                    if seen_root:
                        raise ValueError(f"line {number}: duplicate PreflopConfiguration")
                    seen_root = True
                current_post = None
                section(key, number)
                if key == "PostflopConfiguration":
                    current_post = {"nodePath": None, "sectionIndex": len(sections) - 1}
                    postflop.append(current_post)
            elif key == "Node" and current is not None and current["name"] in {
                "FlopConfigs", "EndFlop", "PostflopConfiguration"
            }:
                node_path = _path(value, number)
                # An explicit marker may precede #Node#. Reuse its empty block.
                if current["name"] != "PostflopConfiguration" or current["entries"]:
                    section("PostflopConfiguration", number)
                    current_post = {"nodePath": None, "sectionIndex": len(sections) - 1}
                    postflop.append(current_post)
                assert current_post is not None
                current_post["nodePath"] = node_path
                current["entries"].append({"key": key, "value": value, "line": number})
            else:
                if current is None:
                    section("Preamble", number)
                assert current is not None
                current["entries"].append({"key": key, "value": value, "line": number})
                if current["name"] == "PreflopConfiguration":
                    if key in {"Pot", "Stack", "PreflopRangeOOP", "PreflopRangeIP"}:
                        if key in root_fields:
                            raise ValueError(f"line {number}: duplicate root field {key}")
                        root_fields.add(key)
                    if key == "Pot":
                        root["pot"] = _integers(value, number, 3)
                    elif key == "Stack":
                        root["stack"] = _integers(value, number, 1)[0]
                    elif key in {"PreflopRangeOOP", "PreflopRangeIP"}:
                        try:
                            weights = [float(word) for word in value.split()]
                        except ValueError as exc:
                            raise ValueError(f"line {number}: invalid range weight") from exc
                        if not weights or any(not math.isfinite(w) or w < 0 for w in weights):
                            raise ValueError(f"line {number}: invalid range weight")
                        root["ranges"][key.removeprefix("PreflopRange")] = weights
                elif current["name"] == "Nodes":
                    node_path = _path(key, number)
                    if node_path in node_paths:
                        raise ValueError(f"line {number}: duplicate node path {node_path}")
                    node_paths.add(node_path)
                    parent, index = node_path.rsplit(".", 1)
                    nodes.append({"path": node_path, "parentPath": parent,
                                  "index": int(index), "label": value, "line": number})
                elif current["name"] == "PostflopConfiguration":
                    assert current_post is not None
                    if key == "Pot":
                        if "pot" in current_post:
                            raise ValueError(f"line {number}: duplicate postflop Pot")
                        current_post["pot"] = _integers(value, number, 1)[0]
                    elif key == "EffectiveStacks":
                        if "effectiveStacks" in current_post:
                            raise ValueError(f"line {number}: duplicate EffectiveStacks")
                        current_post["effectiveStacks"] = _integers(value, number, 1)[0]
        raw.append({"line": number, "text": original,
                    "sectionIndex": len(sections) - 1 if current is not None else None})

    if current is not None:
        current["endLine"] = len(lines)
    if not seen_root or "pot" not in root or "stack" not in root:
        raise ValueError("missing root PreflopConfiguration, Pot or Stack")
    for node in nodes:
        if node["parentPath"] != "0" and node["parentPath"] not in node_paths:
            raise ValueError(f"line {node['line']}: missing parent {node['parentPath']}")
    for config in postflop:
        path = config["nodePath"]
        if path is not None and path not in node_paths:
            start = sections[config["sectionIndex"]]["startLine"]
            raise ValueError(f"line {start}: postflop node {path} is absent from Nodes")
    return {"root": root, "preflopNodes": nodes, "postflopConfigurations": postflop,
            "sections": sections, "rawMetadata": raw}


def scan_archive(path: str | Path) -> dict:
    """Inspect ZIP directory, 32-byte prefixes, and bounded text templates.

    No member is extracted. CFRs are read only for their prefix; the CRC values
    in the result are central-directory declarations, not verified CFR CRCs.
    Fully read short templates receive normal zipfile CRC verification.
    Summaries omit long range vectors and raw template lines; parse_template
    is the separate loss-preserving API for the complete short text.
    """
    archive_path = Path(path)
    members = []
    templates = []
    with ZipFile(archive_path) as archive:
        for info in archive.infolist():
            item = {"path": info.filename, "isDirectory": info.is_dir(),
                    "size": info.file_size, "compressedSize": info.compress_size,
                    "compression": info.compress_type,
                    "declaredCrc32": f"{info.CRC:08x}"}
            members.append(item)
            if info.is_dir():
                continue
            with archive.open(info) as member:
                item["header32Hex"] = member.read(32).hex()
            if not info.filename.lower().endswith(".txt"):
                continue
            template = {"path": info.filename}
            templates.append(template)
            if info.file_size > _MAX_TEMPLATE_BYTES:
                template.update(status="skipped", reason="text exceeds 512 KiB limit")
                continue
            try:
                with archive.open(info) as member:
                    data = member.read(_MAX_TEMPLATE_BYTES + 1)
                if len(data) > _MAX_TEMPLATE_BYTES:
                    raise ValueError("text exceeds 512 KiB limit")
                parsed = parse_template(data.decode("utf-8-sig"))
            except (UnicodeError, ValueError) as exc:
                template.update(status="rejected", error=str(exc))
                continue
            root = parsed["root"]
            template.update(status="parsed", textCrcVerified=True,
                            root={"pot": root["pot"], "stack": root["stack"],
                                  "rangeCounts": {k: len(v) for k, v in root["ranges"].items()}},
                            preflopNodeCount=len(parsed["preflopNodes"]),
                            rootActions=[n for n in parsed["preflopNodes"] if n["parentPath"] == "0"],
                            postflopConfigurations=parsed["postflopConfigurations"],
                            sectionCount=len(parsed["sections"]))
    return {"archive": str(archive_path.resolve()), "archiveSize": archive_path.stat().st_size,
            "scope": "ZIP directory, 32-byte member prefixes, bounded text templates only",
            "cfrCrcVerified": False, "templateCfrIdentityVerified": False,
            "members": members, "templates": templates}
