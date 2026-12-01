import gzip
import json
from pathlib import Path
import struct
import tempfile
import unittest

from test_legacy import sample
from research.pio_cfr.legacy import DecodeError
from research.pio_cfr.recovery import CfrReader, candidate_combo_ranges, candidate_strategy, recover_file


class RecoveryTests(unittest.TestCase):
    def test_source_backed_arrays_and_missing_states(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "test.cfr"
            source.write_bytes(sample())
            with CfrReader(source) as reader:
                rows = list(reader.records())
                self.assertEqual(reader.root_ranges(), [[1.0] * 1326] * 2)
                self.assertEqual(reader.raw_strategy(rows[1]), [[32768] * 169])
                self.assertIsNone(reader.raw_strategy(rows[-1]))
                self.assertIsNone(reader.raw_cache(rows[1]))
                self.assertIsNone(reader.raw_extra(rows[-1]))

    def test_overflow_refuses_candidate_not_clipping(self):
        result = candidate_strategy([[150], [133], [65322]], 4, 1)
        self.assertEqual(result["status"], "invalid-under-hypothesis")
        self.assertEqual(result["invalidColumns"], [0])
        self.assertIsNone(result["probabilities"])

    def test_complete_recovery_offsets_reach_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "test.cfr"
            output = Path(directory) / "bundle"
            source.write_bytes(sample(2000))
            report = recover_file(source, output, [str(i) for i in range(169)])
            self.assertEqual(report["nodes"], 6)
            self.assertFalse(report["nativeSolverInput"])
            with gzip.open(output / "nodes.jsonl.gz", "rt") as stream:
                rows = [json.loads(line) for line in stream]
            self.assertEqual(rows[-1]["end"], source.stat().st_size)
            model = json.loads((output / "preflop-candidates.json").read_text())
            after_raise = model["nodes"][1]
            self.assertEqual(after_raise["candidateReachFactorsByClass"][1][0], 32768 / 65535)
            self.assertEqual(after_raise["candidateReachFactorsByClass"][0][0], 1)
            self.assertFalse(model["strategySemanticsCertified"])
            with self.assertRaises(FileExistsError):
                recover_file(source, output, [str(i) for i in range(169)])

    def test_truncated_tree_does_not_get_completion_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "bad.cfr"
            output = Path(directory) / "partial"
            source.write_bytes(sample()[:-72])
            with self.assertRaises(DecodeError):
                recover_file(source, output, [str(i) for i in range(169)])
            self.assertFalse((output / "manifest.json").exists())
            self.assertEqual(json.loads((output / "STATUS.json").read_text())["status"], "incomplete")

    def range_fixture(self):
        from research.pio_cfr.oracle import hand_class
        cards=[r+s for r in '23456789TJQKA' for s in 'cdhs']
        hands=[a+b for i,a in enumerate(cards) for b in cards[:i]]
        classes=sorted({hand_class(hand) for hand in hands})
        weights=[1.0 if c=='AA' else 0.0 for c in classes]
        node=dict(path='0.0',offset=123,pot=20,remainingStacks=[990,990],candidateReachFactorsByClass=[weights,weights])
        return node,classes,hands

    def test_joint_mass_accounts_for_overlapping_aces(self):
        node,classes,hands=self.range_fixture()
        result=candidate_combo_ranges(node,classes,hands,[])
        self.assertEqual([sum(row) for row in result['playerReachFactors']],[6,6])
        self.assertEqual(result['compatibleJointMass'],6)
        self.assertFalse(result['nativeSolverInput'])

    def test_board_can_make_nonzero_marginals_jointly_impossible(self):
        node,classes,hands=self.range_fixture()
        result=candidate_combo_ranges(node,classes,hands,['As','Kd','Qc'])
        self.assertEqual([sum(row) for row in result['playerReachFactors']],[3,3])
        self.assertEqual(result['status'],'unavailable-zero-joint-reach')

    def test_unknown_ancestor_is_not_a_zero_or_uniform_range(self):
        node,classes,hands=self.range_fixture();node['candidateReachFactorsByClass']=None
        with self.assertRaisesRegex(ValueError,'unavailable'):
            candidate_combo_ranges(node,classes,hands,[])

    def test_invalid_factor_is_not_hidden_by_board_removal(self):
        node,classes,hands=self.range_fixture();node['candidateReachFactorsByClass'][0][classes.index('AA')]=float('nan')
        with self.assertRaisesRegex(ValueError,'invalid candidate factor'):
            candidate_combo_ranges(node,classes,hands,['As','Ah','Ad'])


if __name__ == "__main__":
    unittest.main()
