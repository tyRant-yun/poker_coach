import math
import struct
import unittest

from research.pio_cfr.legacy import (
    DecodeError, HEADER, Header, iter_records, record_payload, root_metadata, summarize,
)


def header(kind, bets, children, hands=169, *, board=(), opaque=(1, 0, 0, 1)):
    return HEADER.pack(kind, *tuple(board), *([0] * (5 - len(board))), len(board),
                       *bets, children, hands, *opaque)


def sample(stack=1000):
    prefix = b"fe7954d5" + bytes(4088)
    root = header(4, (10, 5, 0), 1, 1326) + struct.pack("<2652f", *([1.0] * 2652)) + struct.pack("<fI", .01, stack)
    strategy = struct.pack("<169H", *([32768] * 169))
    first = header(1, (10, 5, 0), 2) + strategy
    response = header(0, (10, stack, 0), 2) + strategy
    terminal = lambda bets: header(3, bets, 0, 1326, opaque=(0, 0, 0, 0))
    return prefix + root + first + response + terminal((stack, stack, 0)) + terminal((10, stack, 0)) + terminal((10, 5, 0))


class LegacyTests(unittest.TestCase):
    def test_dynamic_stack_and_exact_tree(self):
        for stack in (875, 1000, 1250, 2000):
            result = summarize(sample(stack))
            self.assertEqual(result["effectiveStackSourceChips"], stack)
            self.assertEqual(result["effectiveStackBB"], stack / 10)
            self.assertEqual(result["nodeCount"], 6)
            self.assertFalse(result["strategySemanticsCertified"])

    def test_no_magic_and_no_root_are_rejected(self):
        fake = bytes(4096) + header(3, (10, 5, 0), 0, 1326, opaque=(0, 0, 0, 0))
        with self.assertRaisesRegex(DecodeError, "magic"):
            list(iter_records(fake))
        with self.assertRaisesRegex(DecodeError, "root"):
            list(iter_records(b"fe7954d5" + fake[8:]))

    def test_truncation_is_not_a_pass(self):
        original = sample()
        for cut in (1, 72, 144, 216, 300):
            with self.assertRaises(DecodeError):
                list(iter_records(original[:-cut]))

    def test_trailing_bytes_rejected(self):
        with self.assertRaisesRegex(DecodeError, "trailing"):
            list(iter_records(sample() + b"junk"))

    def test_fold_cannot_reduce_contributions(self):
        data = bytearray(sample())
        struct.pack_into("<H", data, len(data) - 72 + 30, 0)
        with self.assertRaisesRegex(DecodeError, "decreased"):
            list(iter_records(data))

    def test_actor_must_change_after_raise(self):
        data = bytearray(sample())
        struct.pack_into("<I", data, 14784 + 72 + 338, 1)
        with self.assertRaisesRegex(DecodeError, "actor|opponent"):
            list(iter_records(data))

    def test_first_actor_is_sb(self):
        data = bytearray(sample())
        struct.pack_into("<I", data, 14784, 0)
        with self.assertRaisesRegex(DecodeError, "first decision"):
            list(iter_records(data))

    def test_node_limit(self):
        with self.assertRaisesRegex(DecodeError, "node limit"):
            list(iter_records(sample(), max_nodes=2))

    def test_subminimum_raise_without_allin_is_rejected(self):
        data = bytearray(sample())
        struct.pack_into("<H", data, 14784 + 72 + 338 + 30, 15)
        with self.assertRaisesRegex(DecodeError, "below minimum"):
            list(iter_records(data))

    def test_unmatched_call_is_rejected(self):
        data = bytearray(sample())
        struct.pack_into("<H", data, len(data) - 216 + 28, 999)
        with self.assertRaisesRegex(DecodeError, "call does not match"):
            list(iter_records(data))

    def test_dead_contribution_change_is_rejected(self):
        data = bytearray(sample())
        struct.pack_into("<H", data, 14784 + 32, 1)
        with self.assertRaisesRegex(DecodeError, "dead contribution changed"):
            list(iter_records(data))

    def test_nonfinite_root_range_rejected(self):
        data = bytearray(sample())
        struct.pack_into("<f", data, 4168, math.nan)
        with self.assertRaisesRegex(DecodeError, "root range"):
            list(iter_records(data))

    def test_contribution_cannot_exceed_stack(self):
        data = bytearray(sample())
        struct.pack_into("<H", data, 14784 + 72 + 338 + 30, 1001)
        with self.assertRaisesRegex(DecodeError, "exceeds"):
            list(iter_records(data))

    def test_high_kind_bytes_are_opaque(self):
        data = bytearray(sample())
        struct.pack_into("<I", data, len(data) - 72, 0xAABBCC03)
        rows = list(iter_records(data))
        self.assertEqual(rows[-1].header.kind, 3)
        self.assertEqual(rows[-1].header.kind_word, 0xAABBCC03)

    def test_cache_flags_fail_explicitly(self):
        h = Header(0, 2, 2, (0,) * 5, 0, (25, 25, 0), 1, 1326, (1, 0, 1, 0))
        with self.assertRaisesRegex(DecodeError, "unknown cache flags"):
            record_payload(bytes(72) + struct.pack("<I", 7), h)

    def test_declared_cache_must_exist(self):
        h = Header(0, 2, 2, (0,) * 5, 0, (25, 25, 0), 1, 1326, (1, 0, 1, 0))
        with self.assertRaisesRegex(DecodeError, "truncated declared payload"):
            record_payload(bytes(72) + struct.pack("<I", 15), h)

    def test_future_strategy_explicitly_omitted(self):
        h = Header(0, 0, 0, (51, 50, 49, 48, 0), 4, (25, 25, 0), 2, 1326, (1, 0, 0, 1))
        result = record_payload(bytes(72), h)
        self.assertEqual(result[2], 0)
        self.assertEqual(result[-1], "strategy-omitted-in-this-profile")


if __name__ == "__main__":
    unittest.main()
