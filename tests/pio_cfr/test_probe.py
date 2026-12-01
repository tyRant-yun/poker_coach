import unittest

from research.pio_cfr.probe import terminal_hypotheses


class TerminalHypothesisTests(unittest.TestCase):
    def test_source_small_pot_separates_433_from_43(self):
        # Observed rake-100 source byte38574622; not a synthesized EV.
        result = terminal_hypotheses([25, 50, 0], [47.834999084472656, 22.834999084472656, 22.834999084472656], "fold", 3)
        self.assertTrue(result["candidates"]["4.33pct_cap2.2"]["matches"])
        self.assertFalse(result["candidates"]["4.3pct_cap2.2"]["matches"])

    def test_preflop_fold_is_distinct_from_allin_call(self):
        values = [997.7999877929688] * 3
        self.assertTrue(terminal_hypotheses([1000, 1000, 0], values, "call", 0)["candidates"]["4.33pct_cap2.2"]["matches"])
        self.assertFalse(terminal_hypotheses([1000, 1000, 0], values, "fold", 0)["candidates"]["4.33pct_cap2.2"]["matches"])

    def test_no_rake_source_relation(self):
        result = terminal_hypotheses([1000, 250, 0], [250, 1000, 1000], "fold", 3)
        self.assertTrue(result["candidates"]["zero"]["matches"])
        self.assertFalse(result["candidates"]["4.33pct_cap2.2"]["matches"])

    def test_unknown_dead_money_is_not_silently_assumed(self):
        with self.assertRaises(ValueError):
            terminal_hypotheses([25, 50, 5], [50, 25, 25], "fold", 3)


if __name__ == "__main__":
    unittest.main()
