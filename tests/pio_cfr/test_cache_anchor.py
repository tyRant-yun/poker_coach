import unittest

from research.pio_cfr.cache_anchor import affine_cf


class CashflowRecurrenceTests(unittest.TestCase):
    def graph(self):
        # Synthetic legal decision: OOP can shove100 or call10 to a cutoff.
        # IP calls a shove with2/3, folds with1/3. Cutoff numbers are opaque.
        return dict(stack=100,nodes={
            0:dict(kind=0,children=[1,4],policyNumerators=[[21845,21845],[43690,43690]]),
            1:dict(kind=1,parent=0,childIndex=0,children=[2,3],policyNumerators=[[43690,43690],[21845,21845]]),
            2:dict(kind=3,parent=1,childIndex=0,action='call',contributions=[100,100,0]),
            3:dict(kind=3,parent=1,childIndex=1,action='fold',contributions=[100,10,0]),
            4:dict(kind=2,parent=0,childIndex=1,cache={'planes':[[7,0],[0,-7]]})})

    def test_terminal_cashflow_and_cache_coefficients_have_independent_expected_values(self):
        t,c,s=affine_cf(self.graph(),0,0,0,[0,2],[(0,1),(2,3)],[-1,1485])
        self.assertAlmostEqual(t,220/9)
        self.assertAlmostEqual(c,28/3)
        self.assertAlmostEqual(s,4/3)

    def test_opponent_action_reach_not_multiplied_twice_and_shift_has_opposite_sign(self):
        first=affine_cf(self.graph(),0,0,0,[0,2],[(0,1),(2,3)],[-1,1485])
        second=affine_cf(self.graph(),0,1,1,[3,0],[(0,1),(2,3)],[495,-1])
        self.assertAlmostEqual(second[0],-110/3)
        self.assertAlmostEqual(second[1],-14)
        self.assertAlmostEqual(second[2],-2)
        for a,b in zip(first,second):self.assertAlmostEqual(3*a+2*b,0)

    def test_missing_equity_is_unknown_not_zero(self):
        with self.assertRaisesRegex(ValueError,'outcome missing'):
            affine_cf(self.graph(),0,0,0,[0,2],[(0,1),(2,3)],[-1,-1])

    def test_zero_compatible_reach_has_no_payoff_contribution(self):
        self.assertEqual(affine_cf(self.graph(),0,0,0,[1,0],[(0,1),(2,3)],[-1,-1]),(0.,0.,0.))

    def test_best_response_chooses_one_action_against_whole_opponent_range(self):
        graph = self.graph()
        graph["nodes"][4]["cache"]["planes"].extend([[100, 0], [0, 100]])
        arguments = (graph, 0, 0, 0, [0, 2], [(0, 1), (2, 3)], [-1, 1485])
        jam = affine_cf(*arguments, best_response=True)
        self.assertAlmostEqual(jam[0], 220 / 3)
        self.assertEqual(jam[1:], (0., 0.))
        self.assertEqual(affine_cf(*arguments, plane_offset=2, best_response=True), (0., 200., 2.))


if __name__=='__main__':unittest.main()
