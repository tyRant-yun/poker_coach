from fractions import Fraction
from pathlib import Path
import tempfile
import unittest

from research.pio_cfr.edge_dataset import require_evidence
from research.pio_cfr.exact_equity import rational
from research.pio_cfr.terminal_validation import direct_errors, fraction, qualify_dataset, seal_bundle, verify_seal


class TerminalValidationTests(unittest.TestCase):
    def case(self):
        return dict(effectiveStackSourceChips=100,cumulativeContributions=[20,100,0],callIncrementSourceChips=80,
                    rows=[dict(equity=rational(Fraction(2,5)),callVsFoldSourceChips=rational(Fraction(0))) for _ in range(169)])

    def response(self,value):
        return ' '.join([value]*169)+'\n'+' '.join(['1']*169)+'\n0'

    def test_original_precision_threshold_is_not_relaxed(self):
        self.assertTrue(direct_errors(self.case(),self.response('0.4'))['passed'])
        self.assertFalse(direct_errors(self.case(),self.response('0.400002'))['passed'])

    def test_missing_rows_and_nonfinite_equity_fail(self):
        with self.assertRaises(ValueError):direct_errors(self.case(),self.response('nan'))
        case=self.case();case['rows']=[]
        with self.assertRaises(ValueError):direct_errors(case,self.response('0.4'))

    def test_fraction_metadata_cannot_hide_a_different_exact_value(self):
        with self.assertRaises(ValueError):fraction(dict(numerator='2',denominator='4',approximate=.5))
        with self.assertRaises(ValueError):fraction(dict(numerator='1',denominator='2',approximate=.51))

    def test_synthetic_evidence_never_qualifies_data(self):
        with self.assertRaisesRegex(ValueError,'synthetic'):
            require_evidence(None,dict(synthetic=True),{})

    def test_sealed_packet_round_trip_and_tampering(self):
        with tempfile.TemporaryDirectory() as directory:
            data=Path(directory)/'case.json';data.write_text('{"value":1}')
            seal_bundle(directory);self.assertEqual(verify_seal(directory),1)
            with self.assertRaisesRegex(ValueError,'already sealed'):seal_bundle(directory)
            data.write_text('{"value":2}')
            with self.assertRaisesRegex(ValueError,'hash mismatch'):verify_seal(directory)
            with self.assertRaisesRegex(ValueError,'sealed bundle'):
                qualify_dataset(directory,None,None,None,None)

    def test_seal_rejects_missing_and_extra_artifacts(self):
        with tempfile.TemporaryDirectory() as directory:
            data=Path(directory)/'case.json';data.write_text('{}');seal_bundle(directory)
            (Path(directory)/'extra.txt').write_text('extra')
            with self.assertRaisesRegex(ValueError,'file set'):verify_seal(directory)


if __name__=='__main__':unittest.main()
