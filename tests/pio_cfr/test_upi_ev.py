import unittest

from research.pio_cfr.upi import UpiError, parse_ev


class UpiEvTests(unittest.TestCase):
    def test_real_zero_mass_nan_and_infinity_do_not_hide_valid_values(self):
        result=parse_ev('inf -inf nan 322.003632\n0 0 0 0.249997377',hands=4)
        self.assertEqual(result['values'],[None,None,None,322.003632])
        self.assertEqual(result['rawEVTokens'],['inf','-inf','nan','322.003632'])

    def test_zero_mass_finite_value_is_not_promoted_to_available_or_zero(self):
        result=parse_ev('42\n0',hands=1)
        self.assertIsNone(result['values'][0])
        self.assertEqual(result['rawEVTokens'],['42'])

    def test_positive_mass_nonfinite_and_bad_mass_are_rejected(self):
        for raw in ['inf\n1','2\n-1','2\nnan','2\ninf','2 3\n1']:
            with self.subTest(raw=raw),self.assertRaises(UpiError):parse_ev(raw,hands=1)


if __name__=='__main__':unittest.main()
