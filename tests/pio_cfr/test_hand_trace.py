from itertools import combinations
import unittest

from research.pio_cfr.hand_trace import interpret_values, locate_pair, raw_pair_for_name
from research.pio_cfr.postflop_balance import compatible_masses


class HandTraceTests(unittest.TestCase):
    def test_blocked_hand_does_not_get_implicit_last_action_probability_one(self):
        result = interpret_values([0,0],blocked=True)
        self.assertEqual(result['rawNumerators'],[0,0,65535])
        self.assertIsNone(result['probabilities'])
        self.assertEqual(result['status'],'blocked-private-cards')

    def test_overflow_is_preserved_and_not_normalized(self):
        result = interpret_values([40000,30000])
        self.assertEqual(result['rawNumerators'][-1],-4465)
        self.assertIsNone(result['probabilities'])

    def test_named_hand_translation_stays_separate_from_raw_identity(self):
        self.assertEqual(raw_pair_for_name('AsAd'),[0,2])
        with self.assertRaises(ValueError):raw_pair_for_name('AsAs')
        identity={'mapping':{'columns':[{'column':0,'candidates':[[0,1],[0,2]]},
                                        {'column':1,'candidates':[[0,1],[0,2]]}]}}
        self.assertEqual(locate_pair(identity,[0,2])['status'],'identity-ambiguous')

    def test_compatible_joint_mass_equals_independent_pair_enumeration(self):
        pairs=list(combinations(range(6),2));weights=list(range(1,16))
        actual=compatible_masses(weights,pairs,cards=6)
        expected=[sum(w for w,opponent in zip(weights,pairs) if set(pair).isdisjoint(opponent)) for pair in pairs]
        self.assertEqual(actual,expected)
        # Different player ranges must still produce the same total joint mass.
        other=list(reversed(weights));a=sum(w*m for w,m in zip(weights,compatible_masses(other,pairs,cards=6)))
        b=sum(w*m for w,m in zip(other,compatible_masses(weights,pairs,cards=6)))
        self.assertEqual(a,b)


if __name__=='__main__':unittest.main()
