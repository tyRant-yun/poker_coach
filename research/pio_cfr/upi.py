"""Bounded, read-only Python UPI client and preflop reference exporter.

This client asks a real engine to decode; it does not emulate its CFR codec.
It never solves, rebuilds a tree, changes strategy, saves, or changes licensing.
"""
from __future__ import annotations

import hashlib
import math
from pathlib import Path
import queue
import re
import subprocess
import threading
import time
import uuid


class UpiError(RuntimeError):
    pass


def quote_path(path):
    value = str(Path(path).resolve())
    if any(char in value for char in '\r\n\0"'):
        raise ValueError("path cannot contain UPI control characters")
    return '"' + value + '"'


class UpiSession:
    def __init__(self, command, *, cwd=None, timeout=15, deadline_seconds=300):
        self.timeout = timeout
        self.deadline = time.monotonic() + deadline_seconds
        self.marker = "__RIVERLINE_" + uuid.uuid4().hex + "__"
        self.transcript = []
        self.usable = True
        self.lines = queue.Queue()
        self.process = subprocess.Popen(command, cwd=cwd, stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                        text=True, encoding="utf-8", errors="replace", bufsize=1,
                                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        def read():
            try:
                for line in self.process.stdout:
                    self.lines.put(line)
            finally:
                self.lines.put(None)
        self.thread = threading.Thread(target=read, daemon=True)
        self.thread.start()
        try:
            self.request("set_end_string " + self.marker)
        except Exception:
            self.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def request(self, command):
        if not self.usable:
            raise UpiError("UPI session unusable after timeout/exit; open a new session")
        if any(char in command for char in "\r\n\0"):
            raise ValueError("one UPI command per request")
        end = min(self.deadline, time.monotonic() + self.timeout)
        if end <= time.monotonic():
            raise UpiError("UPI export deadline exceeded")
        try:
            self.process.stdin.write(command + "\n")
            self.process.stdin.flush()
        except (BrokenPipeError, OSError) as error:
            raise UpiError("engine closed before command") from error
        lines, size = [], 0
        while True:
            try:
                line = self.lines.get(timeout=max(.001, end - time.monotonic()))
            except queue.Empty as error:
                self.usable = False
                self.transcript.append(dict(command=command, status="timeout", raw="".join(lines)))
                raise UpiError("UPI response timed out: " + command.split()[0]) from error
            if line is None:
                self.usable = False
                self.transcript.append(dict(command=command, status="engine-exit", raw="".join(lines)))
                raise UpiError("engine exited without response delimiter")
            if line.strip() == self.marker:
                break
            size += len(line)
            if size > 16 * 1024 * 1024:
                self.usable = False
                raise UpiError("UPI response exceeds16MiB budget")
            lines.append(line)
        raw = "".join(lines).rstrip("\r\n")
        self.transcript.append(dict(command=command, raw=raw))
        if re.search(r"(?im)^\s*ERROR\s*:", raw):
            raise UpiError(raw)
        return raw

    def close(self):
        if self.process.poll() is None:
            try:
                self.process.stdin.write("exit\n")
                self.process.stdin.flush()
                self.process.wait(timeout=1)
            except (OSError, subprocess.TimeoutExpired):
                self.process.kill()
                self.process.wait(timeout=2)
        self.thread.join(timeout=1)
        for stream in (self.process.stdin, self.process.stdout):
            try:
                stream.close()
            except OSError:
                # Windows can report EINVAL while flushing an already dead pipe.
                pass


def parse_node(raw):
    lines = raw.strip().splitlines()
    if len(lines) < 6 or not re.fullmatch(r"r(?::[A-Za-z0-9.]+)*", lines[0].strip()):
        raise UpiError("unexpected show_node format")
    try:
        pot = [int(word) for word in lines[3].split()]
        children = int(lines[4].split()[0])
    except (ValueError, IndexError) as error:
        raise UpiError("unexpected node ledger/children") from error
    if len(pot) != 3 or children < 0:
        raise UpiError("invalid node ledger/children")
    return dict(id=lines[0].strip(), kind=lines[1].split()[0], board=lines[2].split(),
                potRaw=pot, childCount=children, flagsRaw="\n".join(lines[5:]))


def parse_children(raw):
    if not raw.strip():
        return []
    blocks = re.split(r"(?m)^child\s+\d+:\s*\r?\n", raw)
    if blocks[0].strip() or len(blocks) < 2:
        raise UpiError("unexpected show_children format")
    return [parse_node(block) for block in blocks[1:]]


def parse_vectors(raw, count):
    rows = [[float(value) for value in line.split()] for line in raw.splitlines() if line.strip()]
    if len(rows) != count or any(len(row) != 1326 for row in rows):
        raise UpiError("expected action-major1326-combo vectors")
    if any(not math.isfinite(value) for row in rows for value in row):
        raise UpiError("nonfinite UPI vector")
    return rows


def parse_ev(raw, hands=1326):
    """UPI conditional EV + matchups; zero-quality rows stay unavailable.

    Real Pio can return nan/inf on zero-matchup rows. These raw tokens are
    retained as evidence, while a nonfinite value on positive mass is invalid.
    No unit or origin conversion is performed by this parser.
    """
    lines = [line.split() for line in raw.splitlines() if line.strip()]
    if len(lines) != 2 or any(len(row) != hands for row in lines):
        raise UpiError("expected EV and matchup vectors")
    values, matchups, statuses = [], [], []
    for token, mass_token in zip(*lines):
        try:
            value, mass = float(token), float(mass_token)
        except ValueError as error:
            raise UpiError("nonnumeric EV/matchup token") from error
        if not math.isfinite(mass) or mass < 0:
            raise UpiError("invalid matchup mass")
        if mass and not math.isfinite(value):
            raise UpiError("nonfinite EV on positive matchup mass")
        values.append(value if mass else None)
        matchups.append(mass)
        statuses.append("available" if mass else "unavailable-zero-matchup-mass")
    return dict(values=values, matchups=matchups, statuses=statuses,
                rawEVTokens=lines[0], origin="unchanged engine output")


def export_preflop(session, source, *, max_nodes=2048):
    source = Path(source)
    with source.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    result = dict(schema="riverline-upi-reference/1", sourceSha256=digest,
                  sourcePath=str(source.resolve()), status="incomplete", synthetic=False,
                  strategySemanticsCertified=False, nodes=[], optionalErrors=[])
    version = session.request("show_version")
    result["engineVersionRaw"] = version
    startup = "\n".join(entry.get("raw", "") for entry in getattr(session, "transcript", [])[:1])
    result["engineStartupRaw"] = startup
    if "free" in (version + "\n" + startup).lower():
        result.update(status="unavailable-free-engine", loadTreeAttempted=False,
                      reason="existing evidence: load_tree not supported; no retry")
        return result
    session.request("set_threads 1")
    session.request("set_always_recalc 0 0")
    result["handOrder"] = session.request("show_hand_order").split()
    result["classOrder"] = session.request("show_preflop_order").split()
    if len(set(result["handOrder"])) != 1326 or len(set(result["classOrder"])) != 169:
        raise UpiError("invalid engine hand/class order")
    result["loadTreeAttempted"] = True
    session.request("load_tree " + quote_path(source) + " auto")
    result["effectiveStackRaw"] = session.request("show_effective_stack")
    result["treeInfoRaw"] = session.request("show_tree_info")
    for command in ("show_build_version", "show_save_version " + quote_path(source),
                    "show_metadata " + quote_path(source)):
        try:
            result[command.split()[0]] = session.request(command)
        except UpiError as error:
            result["optionalErrors"].append(dict(command=command.split()[0], error=str(error)))
    pending, seen = [parse_node(session.request("show_node r"))], set()
    while pending:
        node = pending.pop(0)
        if node["id"] in seen:
            raise UpiError("duplicate/cyclic UPI node")
        if len(seen) >= max_nodes:
            raise UpiError("UPI preflop node budget exceeded")
        seen.add(node["id"])
        if node["board"]:
            raise UpiError("preflop traversal unexpectedly entered a dealt board")
        if node["kind"] in ("OOP_DEC", "IP_DEC", "ROOT", "ROOT_NODE"):
            children = parse_children(session.request("show_children " + node["id"]))
            if len(children) != node["childCount"]:
                raise UpiError("UPI child count mismatch")
            node["children"] = [child["id"] for child in children]
            pending.extend(children)
            if node["kind"] in ("OOP_DEC", "IP_DEC"):
                node["strategy"] = parse_vectors(session.request("show_strategy " + node["id"]), len(children))
                node["rangeOOP"] = parse_vectors(session.request("show_range OOP " + node["id"]), 1)[0]
                node["rangeIP"] = parse_vectors(session.request("show_range IP " + node["id"]), 1)[0]
        elif node["kind"] not in ("SPLIT_NODE", "END_NODE"):
            raise UpiError("unknown UPI node kind " + node["kind"])
        result["nodes"].append(node)
    result.update(status="exported-frequency-reference; qualification-required",
                  evExported=False, nodeCount=len(seen))
    return result
