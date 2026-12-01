from fractions import Fraction as F
from itertools import product
import unittest

from research.pio_cfr.cache_balance import balance_box, point_balance


class PrefixBalanceTests(unittest.TestCase):
    def test_balance_does_not_double_count_combo_multiplicity(self):
        # Synthetic aggregate prefixes already include their own multiplicities.
        planes = [[4], [-6]]
        weights = [[F(1,2)], [F(1,3)]]
        value, magnitude = point_balance(planes, weights, hands=1)
        self.assertEqual(value, 0)
        self.assertEqual(magnitude, 4)
        twice_weighted, _ = point_balance(planes, [[F(1,2)*6], [F(1,3)*12]], hands=1)
        self.assertEqual(twice_weighted, -12)

    def test_signed_envelope_contains_feasible_correlated_policies(self):
        planes = [[4, -2], [-6, 3]]
        lower = [[F(1,4), F(1,4)], [F(1,4), F(1,4)]]
        upper = [[F(3,4), F(3,4)], [F(3,4), F(3,4)]]
        lo, hi = balance_box(planes, lower, upper, hands=2)
        for a, b in product([F(1,4), F(1,2), F(3,4)], repeat=2):
            weights = [[a, 1-a], [b, 1-b]]
            actual, _ = point_balance(planes, weights, hands=2)
            self.assertLessEqual(lo, actual)
            self.assertLessEqual(actual, hi)

    def test_nonfinite_cache_and_impossible_range_fail(self):
        with self.assertRaisesRegex(ValueError, 'nonfinite'):
            point_balance([[float('nan')], [0]], [[F(1)], [F(1)]], hands=1)
        with self.assertRaisesRegex(ValueError, 'probability domain'):
            balance_box([[1], [1]], [[F(1)], [F(0)]], [[F(0)], [F(1)]], hands=1)


if __name__=='__main__':unittest.main()
