from fractions import Fraction
import json
from pathlib import Path
import struct
import tempfile
import unittest

from test_legacy import sample
from research.pio_cfr.exact_equity import BOARDS_PER_PAIR, EquityCounts, call_vs_fold, exact_reach
from research.pio_cfr.oracle import hand_class
from research.pio_cfr.recovery import recover_file


class ExactPayoffTests(unittest.TestCase):
    def test_exact_marginal_sign_is_not_rounded_to_zero(self):
        edge=Fraction(2,5)
        self.assertEqual(call_vs_fold(edge,100,20),0)
        self.assertEqual(call_vs_fold(edge+Fraction(1,10**12),100,20),Fraction(1,5*10**9))
        self.assertEqual(call_vs_fold(edge-Fraction(1,10**12),100,20),-Fraction(1,5*10**9))

    def test_dead_money_and_explicit_fee_change_threshold(self):
        self.assertEqual(call_vs_fold(Fraction(1,2),100,0,dead=20),10)
        self.assertEqual(call_vs_fold(Fraction(1,2),100,0,rake=Fraction(22,10)),-Fraction(11,10))

    def test_payoff_rejects_unknown_equity_and_impossible_commitment(self):
        with self.assertRaises(ValueError):call_vs_fold(.5,100,20)
        with self.assertRaises(ValueError):call_vs_fold(Fraction(1,2),100,101)
        with self.assertRaises(ValueError):call_vs_fold(Fraction(1,2),100,20,rake=.1)

    def test_exact_reach_preserves_source_integer_products(self):
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'fixture.cfr';source.write_bytes(sample())
            dest=Path(directory)/'bundle';recover_file(source,dest,[str(i) for i in range(169)])
            model=json.loads((dest/'preflop-candidates.json').read_text())
        values=exact_reach(model);node=model['nodes'][1]
        self.assertEqual(values[node['index']]['numerators'][1][0],32768)
        self.assertEqual(values[node['index']]['denominators'][1],65535)
        model['nodes'][1]['parentIndex']=999
        with self.assertRaisesRegex(ValueError,'ancestor'):
            exact_reach(model)


class CountTableTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cards=[r+s for r in '23456789TJQKA' for s in 'cdhs']
        cls.hands=[a+b for i,a in enumerate(cards) for b in cards[:i]]
        cls.classes=sorted({hand_class(h) for h in cls.hands})
        groups={c:[] for c in cls.classes}
        for h in cls.hands:groups[hand_class(h)].append({h[:2],h[2:]})
        totals=[sum(a.isdisjoint(b) for a in groups[x] for b in groups[y])*BOARDS_PER_PAIR for x in cls.classes for y in cls.classes]
        cls.synthetic=[v//2 for v in totals]+[0]*28561
        # Synthetic outcome counts, deliberately NOT a real equity oracle.
        # Exact 1:4 compatible-class ratio must not become equal-class weighting.
        i=cls.classes.index('K2o')
        for villain,numerator in [('KK',1),('Q3o',5)]:
            j=cls.classes.index(villain);v=totals[i*169+j]
            cls.synthetic[j*169+i]=v*numerator//8
            cls.synthetic[i*169+j]=v*(8-numerator)//8

    def table(self, directory, values=None):
        path=Path(directory)/'synthetic.dat'
        path.write_bytes(struct.pack('<57122d',*(values or self.synthetic)))
        return EquityCounts(path,self.classes,self.hands)

    def test_blockers_can_flip_a_marginal_decision(self):
        with tempfile.TemporaryDirectory() as directory:
            table=self.table(directory);weights=[int(c in ['KK','Q3o']) for c in self.classes]
            self.assertEqual(table.compatible[self.classes.index('K2o')*169+self.classes.index('KK')],36)
            self.assertEqual(table.compatible[self.classes.index('K2o')*169+self.classes.index('Q3o')],144)
            equity=table.equity('K2o',weights)
            self.assertEqual(equity,Fraction(21,40))
            self.assertEqual(call_vs_fold(equity,100,20),25)
            self.assertEqual(call_vs_fold(Fraction(3,8),100,20),-5)
            interval=table.decision_sign_bound('K2o',weights,100,20)
            self.assertTrue(interval['signStable'])
            self.assertGreater(int(interval['lowerNumerator']),0)

    def test_exact_tie_is_not_called_robust_to_weight_perturbation(self):
        with tempfile.TemporaryDirectory() as directory:
            table=self.table(directory);weights=[int(c=='AA') for c in self.classes]
            interval=table.decision_sign_bound('KK',weights,100,0)
            self.assertFalse(interval['signStable'])

    def test_zero_compatible_range_is_unknown_not_zero_equity(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertIsNone(self.table(directory).equity('AA',[0]*169))

    def test_corrupted_count_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            changed=self.synthetic.copy();changed[0]+=1
            with self.assertRaisesRegex(ValueError,'conservation'):
                self.table(directory,changed)


if __name__=='__main__':unittest.main()
