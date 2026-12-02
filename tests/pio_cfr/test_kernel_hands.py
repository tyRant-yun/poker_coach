from fractions import Fraction
import unittest

import numpy as np

from research.pio_cfr.chance_kernel import class_count, normalization
from research.pio_cfr.hand_cashflow import closing_shove
from research.pio_cfr.suit_identity import swapped


class KernelHandTests(unittest.TestCase):
    def test_pair_chance_is_normalized_and_shared_by_both_players(self):
        live = np.array([[1, 1, 0], [1, 0, 1], [1, 1, 1]], dtype=float)
        weights = np.array([1., 2., 3.])
        hero, denominators = normalization(weights, live, 0)
        opponent, reverse = normalization(weights, live, 1)
        common = weights * live[:, 0] * live[:, 1]
        self.assertEqual(denominators[1], reverse[0])
        self.assertEqual(sum(common / denominators[1]), 1)
        self.assertNotEqual(sum(common / hero), sum(common / opponent))
        self.assertEqual([class_count(h) for h in ("QQ", "AKs", "AKo")], [6, 4, 12])

    def test_shove_conditions_on_check_then_call_exactly_once(self):
        # One always-checking opponent folds, another checks 1/2 and calls.
        values = closing_shove([1, 2, 100], [2, 1, 2], [0, 2, 2], [0, 1485, -1],
                               stack=100, invested=40, blind=2, denominator=2)
        self.assertEqual(values["callProbability"], Fraction(1, 2))
        self.assertEqual(values["equityWhenCalled"], Fraction(3, 4))
        self.assertEqual(values["globalEVBB"], Fraction(45, 2))
        self.assertEqual(values["decisionEVBB"], Fraction(85, 2))

    def test_no_call_keeps_conditional_equity_unknown_and_fold_payoff_known(self):
        values = closing_shove([1], [3], [0], [0], stack=100, invested=40, blind=2)
        self.assertIsNone(values["equityWhenCalled"])
        self.assertEqual(values["globalEVBB"], 20)
        missing = closing_shove([1], [0], [3], [0], stack=100, invested=40, blind=2)
        self.assertEqual(missing, {"status": "unavailable-zero-compatible-check-reach"})

    def test_swapping_absent_suits_preserves_rank_and_is_reversible(self):
        self.assertEqual(swapped((1, 49), 1, 2), (2, 50))
        self.assertEqual(swapped((2, 50), 1, 2), (1, 49))
        self.assertEqual(swapped((0, 4), 1, 2), (0, 4))
