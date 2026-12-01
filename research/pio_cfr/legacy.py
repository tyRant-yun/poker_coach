"""Strict sequential reader for the observed fe7954d5 HU micro-save family.

Record boundaries are derived from this explicit profile, never by scanning
for likely headers. Unidentified fields are retained and do not certify EV.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import math
import struct
from typing import Iterator

PROFILE = "fe7954d5-hu-micro/1"
MAGIC = b"fe7954d5"
ROOT_OFFSET = 4096
HEADER = struct.Struct("<I5II4HI4Q")


class DecodeError(ValueError):
    def __init__(self, offset: int, reason: str, category: str = "invalid"):
        self.offset, self.reason, self.category = offset, reason, category
        super().__init__(f"{category} at byte {offset}: {reason}")


@dataclass(frozen=True)
class Header:
    offset: int
    kind: int
    kind_word: int
    board: tuple[int, ...]
    board_count: int
    contributions: tuple[int, int, int]
    children: int
    hands: int
    opaque: tuple[int, ...]


@dataclass(frozen=True)
class Record:
    header: Header
    end: int
    parent_index: int | None
    child_index: int | None
    action: str | None
    action_role: str | None
    strategy_offset: int | None
    strategy_bytes: int
    cache_offset: int | None
    cache_bytes: int
    extra_offset: int | None
    extra_bytes: int
    strategy_status: str
    full_raise_increment: int


@dataclass
class Frame:
    index: int
    record: Record
    remaining: int


def require(condition: bool, offset: int, reason: str, category: str = "invalid") -> None:
    if not condition:
        raise DecodeError(offset, reason, category)


def read_header(data, offset: int, stack: int | None = None) -> Header:
    require(offset + HEADER.size <= len(data), offset, "truncated node header")
    fields = HEADER.unpack_from(data, offset)
    kind = fields[0] & 255
    count = fields[6]
    require(kind in (0, 1, 2, 3, 4), offset, f"unknown kind byte {kind}", "unsupported")
    require(count in (0, 3, 4, 5), offset + 24, f"unsupported board count {count}", "unsupported")
    board = tuple(fields[1:1 + count])
    require(all(card < 52 for card in board) and len(set(board)) == count,
            offset + 4, "invalid or repeated public card codes")
    contributions = tuple(fields[7:10])
    if stack is not None:
        require(max(contributions[:2]) <= stack, offset + 28, "contribution exceeds effective stack")
    children, hands = fields[10:12]
    require(1 <= hands <= 1326, offset + 36, f"unsupported hands field {hands}", "unsupported")
    if kind in (0, 1):
        require(1 <= children <= 256, offset + 34, f"unsupported decision child count {children}", "unsupported")
    elif kind == 2:
        require(count < 5 and 1 <= children <= 22100, offset + 34, "invalid chance child count/street")
    elif kind == 3:
        require(children == 0, offset + 34, "terminal node has children")
    else:
        require(offset == ROOT_OFFSET and count == 0 and children == 1 and hands == 1326,
                offset, "invalid root or repeated root")
    return Header(offset, kind, fields[0], tuple(fields[1:6]), count,
                  contributions, children, hands, tuple(fields[12:]))


def root_metadata(data) -> dict:
    require(len(data) >= ROOT_OFFSET + 72, 0, "file shorter than root header")
    require(data[:8] == MAGIC, 0, "unrecognized magic", "unsupported")
    root = read_header(data, ROOT_OFFSET)
    require(root.kind == 4, ROOT_OFFSET, "kind4 root required")
    footer_offset = ROOT_OFFSET + 72 + 2 * root.hands * 4
    require(footer_offset + 8 <= len(data), footer_offset, "truncated root ranges/footer")
    opaque_float, stack = struct.unpack_from("<fI", data, footer_offset)
    require(math.isfinite(opaque_float), footer_offset, "nonfinite root footer float")
    require(0 < stack <= 65535 and stack >= max(root.contributions[:2]),
            footer_offset + 4, "unsupported effective stack", "unsupported")
    ranges = struct.unpack_from("<2652f", data, ROOT_OFFSET + 72)
    require(all(math.isfinite(v) and v >= 0 for v in ranges), ROOT_OFFSET + 72, "invalid root range values")
    require(0 < root.contributions[1] <= root.contributions[0], ROOT_OFFSET + 28,
            "profile requires HU BB/SB initial contributions", "unsupported")
    return {"profile": PROFILE, "rootOffset": ROOT_OFFSET, "headerBytes": 72,
            "rangeOffset": ROOT_OFFSET + 72, "rangeValues": 2652,
            "rootFooterOffset": footer_offset, "rootFooterFloatUnidentified": opaque_float,
            "effectiveStackSourceChips": stack,
            "initialContributions": list(root.contributions),
            "bigBlindSourceChips": root.contributions[0],
            "effectiveStackBB": stack / root.contributions[0],
            "firstDecisionOffset": footer_offset + 8,
            "rakeStatus": "not identified", "strategySemanticsCertified": False}


def record_payload(data, header: Header) -> tuple[int, int, int, int, int, int, int, str]:
    """Return end and explicitly typed region offsets/sizes for this profile."""
    cursor = header.offset + 72
    strategy_offset = cache_offset = extra_offset = 0
    strategy_bytes = cache_bytes = extra_bytes = 0
    status = "not-a-decision"
    if header.kind == 4:
        cursor += header.hands * 8 + 8
    elif header.kind in (0, 1):
        if header.board_count == 0:
            require(header.hands == 169, header.offset + 36, "preflop strategy must use observed169 layout", "unsupported")
            strategy_bytes = (header.children - 1) * header.hands * 2
            strategy_offset = cursor
            cursor += strategy_bytes
            status = "raw-u16-unverified"
        elif header.board_count == 3:
            require(header.hands == 1326, header.offset + 36, "flop strategy must use observed1326 layout", "unsupported")
            strategy_bytes = (header.children - 1) * header.hands * 2
            strategy_offset = cursor
            cursor += strategy_bytes
            if header.opaque[2]:
                extra_offset, extra_bytes = cursor, 1332
                cursor += extra_bytes
            status = "raw-u16-unverified" if strategy_bytes else "single-action-no-stored-array"
        else:
            status = "strategy-omitted-in-this-profile"
    elif header.kind == 2:
        require(header.hands == 1326, header.offset + 36, "chance block hands layout", "unsupported")
        if header.opaque[2]:
            require(cursor + 4 <= len(data), cursor, "truncated cache flag")
            flags = struct.unpack_from("<I", data, cursor)[0]
            require(flags == 15, cursor, f"unknown cache flags {flags}", "unsupported")
            cache_offset, cache_bytes = cursor, 4 + 4 * 1326 * 4 + 64
            cursor += cache_bytes
    elif header.kind == 3 and header.opaque[2]:
        extra_offset, extra_bytes = cursor, 12
        cursor += extra_bytes
    require(cursor <= len(data), header.offset, "truncated declared payload")
    return cursor, strategy_offset, strategy_bytes, cache_offset, cache_bytes, extra_offset, extra_bytes, status


def validate_edge(parent: Record, child: Header, stack: int, bb: int) -> tuple[str | None, str | None, int]:
    p = parent.header
    a, b = p.contributions, child.contributions
    offset = child.offset
    require(a[2] == b[2], offset + 32, "dead contribution changed on edge")
    if p.kind == 4:
        require(child.kind == 1 and child.board_count == 0 and a == b,
                offset, "invalid first decision")
        return None, None, bb
    if p.kind == 2:
        expected = 3 if p.board_count == 0 else p.board_count + 1
        require(child.board_count == expected and a == b and
                child.board[:p.board_count] == p.board[:p.board_count],
                offset, "chance child board/contributions mismatch")
        return None, None, bb
    actor = p.kind
    require(child.board_count == p.board_count and child.board[:p.board_count] == p.board[:p.board_count],
            offset, "decision edge changes public board")
    require(b[1 - actor] == a[1 - actor] and b[actor] >= a[actor], offset + 28,
            "opponent contribution changed or actor contribution decreased")
    require(child.kind not in (0, 1) or child.kind == 1 - actor, offset, "same actor acts twice")
    increment = parent.full_raise_increment
    if b[actor] > max(a[:2]):
        require(child.kind == 1 - actor, offset, "raise must lead to opponent decision")
        new_increment = b[actor] - max(a[:2])
        require(new_increment >= increment or b[actor] == stack, offset + 28, "raise below minimum without all-in")
        return "raise", "raise", max(increment, new_increment)
    if b[actor] > a[actor]:
        require(b[actor] == a[1 - actor], offset + 28, "call does not match outstanding contribution")
        limp = p.board_count == 0 and max(a[:2]) == bb and actor == 1
        require(child.kind == 0 if limp else child.kind in (2, 3), offset,
                "call continuation must close betting except the BB limp option")
        return "call", "limp" if limp else "call", increment
    require(a == b, offset + 28, "unchanged action must keep all contributions")
    if a[actor] < a[1 - actor]:
        require(child.kind == 3, offset, "fold must lead to terminal")
        return "fold", "fold", increment
    require(a[actor] == a[1 - actor], offset, "invalid check")
    return "check", "check", increment


def iter_records(data, *, max_nodes: int = 5_000_000) -> Iterator[Record]:
    metadata = root_metadata(data)
    stack_size = metadata["effectiveStackSourceChips"]
    bb = metadata["bigBlindSourceChips"]
    cursor = ROOT_OFFSET
    frames: list[Frame] = []
    count = 0
    while cursor < len(data):
        require(count < max_nodes, cursor, "node limit exceeded", "resource-limit")
        while frames and frames[-1].remaining == 0:
            frames.pop()
        if count:
            require(bool(frames), cursor, "trailing data or orphan node")
        header = read_header(data, cursor, stack_size)
        if count == 0:
            require(header.kind == 4, cursor, "missing root")
        else:
            require(header.kind != 4, cursor, "repeated root")
        end, so, sb, co, cb, xo, xb, status = record_payload(data, header)
        parent_index = child_index = None
        action = role = None
        full_raise_increment = bb
        if frames:
            frame = frames[-1]
            parent_index = frame.index
            child_index = frame.record.header.children - frame.remaining
            frame.remaining -= 1
            action, role, full_raise_increment = validate_edge(frame.record, header, stack_size, bb)
        record = Record(header, end, parent_index, child_index, action, role,
                        so or None, sb, co or None, cb, xo or None, xb, status, full_raise_increment)
        if header.children:
            frames.append(Frame(count, record, header.children))
        yield record
        count += 1
        cursor = end
    require(cursor == len(data), cursor, "record boundary does not equal EOF")
    require(all(frame.remaining == 0 for frame in frames), cursor, "missing child subtree")


def summarize(data, *, max_nodes: int = 5_000_000) -> dict:
    result = root_metadata(data)
    counts = Counter()
    records = 0
    strategy_values = 0
    caches = 0
    preflop = []
    for index, record in enumerate(iter_records(data, max_nodes=max_nodes)):
        h = record.header
        counts[f"{h.kind}:{h.board_count}"] += 1
        records += 1
        strategy_values += record.strategy_bytes // 2
        caches += bool(record.cache_bytes)
        if h.board_count == 0:
            preflop.append({"index": index, "offset": h.offset, "end": record.end,
                            "kind": h.kind, "contributions": list(h.contributions),
                            "children": h.children, "hands": h.hands,
                            "parentIndex": record.parent_index, "childIndex": record.child_index,
                            "action": record.action, "actionRole": record.action_role,
                            "strategyOffset": record.strategy_offset,
                            "strategyBytes": record.strategy_bytes})
    result.update(nodeCount=records, countsByKindAndBoard=dict(counts),
                  storedU16Values=strategy_values, cacheBlocks=caches,
                  sourceBytes=len(data), preflopRecords=preflop,
                  allRecordBoundariesAndPokerEdgesChecked=True,
                  actionEVStatus="unidentified/not exported")
    return result
