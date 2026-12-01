from fractions import Fraction as F
from itertools import product
from types import SimpleNamespace
import unittest

from research.pio_cfr.frequency_audit import (
    ROOT_DEALS, class_orders, decode_strategy, ev_box, hypothesis_catalogue,
    probability_boxes, regret_lower,
)


def classes():
    ranks = 'AKQJT98765432'
    return [a + a for a in ranks] + [a + b + s for i, a in enumerate(ranks) for b in ranks[i + 1:] for s in 'so']


class ProbabilityEnvelopeTests(unittest.TestCase):
    def test_last_action_accumulates_stored_column_errors(self):
        lo, hi = probability_boxes([[3], [5]], denominator=10, hands=1)
        self.assertEqual(lo, [[F(1,5)], [F(2,5)], [F(0)]])
        self.assertEqual(hi, [[F(2,5)], [F(3,5)], [F(2,5)]])
        # Feasible policies reuse the same stored values: residual is correlated.
        for first, second in product([F(1,5), F(3,10), F(2,5)], [F(2,5), F(1,2), F(3,5)]):
            if first + second <= 1:
                true = [first, second, 1-first-second]
                self.assertTrue(all(lo[i][0] <= true[i] <= hi[i][0] for i in range(3)))

    def test_point_overflow_is_distinct_from_interval_feasibility(self):
        spec = hypothesis_catalogue(classes())[0]
        with self.assertRaisesRegex(ValueError, 'simplex'):
            decode_strategy([[40000], [25536]], 3, spec, hands=1)
        lo, hi = probability_boxes([[40000], [25536]], hands=1)
        self.assertLessEqual(lo[-1][0], hi[-1][0])
        with self.assertRaisesRegex(ValueError, 'infeasible'):
            probability_boxes([[40000], [30000]], hands=1)

    def test_endpoints_bound_true_values_without_replacing_point(self):
        lo, hi = probability_boxes([[0, 65535]], hands=2)
        self.assertEqual(lo[0], [F(0), F(65534,65535)])
        self.assertEqual(hi[0], [F(1,65535), F(1)])

    def test_fixed_layout_and_action_alternatives_have_different_meanings(self):
        specs = {s['id']:s for s in hypothesis_catalogue(classes())}
        raw = [[10000,20000],[30000,40000]]
        regular, _ = decode_strategy(raw, 3, specs['baseline'], hands=2)
        first, _ = decode_strategy(raw, 3, specs['residual-first'], hands=2)
        self.assertEqual(regular, [[10000,20000],[30000,40000],[25535,5535]])
        # The second hand-major column overflows and must not be normalized.
        with self.assertRaisesRegex(ValueError, 'simplex'):
            decode_strategy(raw, 3, specs['hand-major'], hands=2)
        self.assertEqual(first, [regular[-1], *regular[:-1]])

    def test_half_float_has_no_nan_or_infinite_probability_escape(self):
        half = next(s for s in hypothesis_catalogue(classes()) if s['id']=='ieee-half')
        with self.assertRaisesRegex(ValueError, 'half-float'):
            decode_strategy([[65516]], 2, half, hands=1)

    def test_all_declared_orders_are_complete_permutations(self):
        original = classes()
        for order in class_orders(original).values():
            self.assertEqual(len(order),169)
            self.assertEqual(set(order),set(original))
        self.assertEqual(ROOT_DEALS,1624350)


class PayoffEnvelopeTests(unittest.TestCase):
    def table(self):
        # Two synthetic cells: Hero wins 1/4 or 3/4 with no ties.
        counts, ties = [0]*28561, [0]*28561
        counts[2*169+0], counts[0*169+2] = 1,3
        counts[3*169+0], counts[0*169+3] = 3,1
        return SimpleNamespace(counts=counts,ties=ties)

    def bounds(self,a,b):
        values=[F(0)]*169
        values[2],values[3]=a,b
        return values

    def test_all_exact_mixture_payoffs_inside_interval_for_both_signs(self):
        table=self.table()
        lower=self.bounds(F(1,4),F(1,8));upper=self.bounds(F(1,2),F(3,4))
        for committed in (0,20,90):
            low,high=ev_box(table,0,lower,upper,100,committed)
            for a,b in product([F(1,4),F(3,8),F(1,2)],[F(1,8),F(7,16),F(3,4)]):
                actual=200*(a+3*b)/(4*(a+b))-(100-committed)
                self.assertLessEqual(low,actual)
                self.assertLessEqual(actual,high)

    def test_zero_possible_mass_unknown_and_zero_lower_mass_physical_bound(self):
        table=self.table();zero=[F(0)]*169
        self.assertIsNone(ev_box(table,0,zero,zero,100,20))
        self.assertEqual(ev_box(table,0,zero,self.bounds(F(1),F(0)),100,20),(F(-80),F(120)))

    def test_local_regret_lower_survives_correlated_weights_and_policy(self):
        table=self.table();lo=self.bounds(F(3,4),F(1,16));hi=self.bounds(F(1),F(1,8))
        ev_lo,ev_hi=ev_box(table,0,lo,hi,100,0)
        bound=regret_lower(ev_lo,ev_hi,F(1,4),F(3,4))
        self.assertGreater(bound,0)
        for a,b,p in product([F(3,4),F(1)],[F(1,16),F(1,8)],[F(1,4),F(3,4)]):
            ev=200*(a+3*b)/(4*(a+b))-100
            actual=max(F(0),ev)-p*ev
            self.assertLessEqual(bound,actual)
        self.assertEqual(regret_lower(F(-1),F(1),F(1,4),F(3,4)),0)
        self.assertEqual(regret_lower(F(2),F(3),F(1,4),F(3,4)),F(1,2))


if __name__=='__main__':unittest.main()
