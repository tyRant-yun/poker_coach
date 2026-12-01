import unittest

from research.pio_cfr.reconstruct import compare_template, reconstruct_preflop


class ReconstructionTests(unittest.TestCase):
    def model(self):
        rows = [
            dict(index=0, parentIndex=None, childIndex=None, kind=4, contributions=[10, 5, 0], action=None, actionRole=None),
            dict(index=1, parentIndex=0, childIndex=0, kind=1, contributions=[10, 5, 0], action=None, actionRole=None),
            dict(index=2, parentIndex=1, childIndex=0, kind=0, contributions=[10, 10, 0], action="call", actionRole="limp"),
            dict(index=3, parentIndex=2, childIndex=0, kind=2, contributions=[10, 10, 0], action="check", actionRole="check"),
        ]
        return reconstruct_preflop(dict(preflopRecords=rows, effectiveStackSourceChips=875,
                                       effectiveStackBB=87.5, initialContributions=[10, 5, 0]))

    def template(self):
        return dict(root=dict(pot=[10, 5, 0], stack=875), preflopNodes=[
            dict(path="0.0", label="Limp"), dict(path="0.0.0", label="CheckCall")],
            postflopConfigurations=[dict(nodePath="0.0.0", pot=20, effectiveStacks=865)])

    def test_limp_remains_call_in_rule_model(self):
        node = self.model()["nodes"][1]
        self.assertEqual(node["action"], "call")
        self.assertEqual(node["actionRole"], "limp")
        self.assertEqual(node["templateLabelCandidate"], "Limp")

    def test_template_match_includes_postflop_ledger(self):
        result = compare_template(self.model(), self.template())
        self.assertEqual(result["status"], "structure-matched-not-semantic-certification")
        self.assertEqual(result["postflopConfigurationsCompared"], 1)
        self.assertFalse(result["strategySemanticsCertified"])

    def test_filename_similarity_cannot_override_stack(self):
        model = self.model()
        model["root"]["stack"] = 870
        result = compare_template(model, self.template())
        self.assertEqual(result["status"], "mismatch")
        self.assertEqual(result["rootDifferences"][0], dict(field="stack", cfr=870, template=875))

    def test_incomplete_template_and_wrong_label_reported(self):
        template = self.template()
        template["preflopNodes"] = [dict(path="0.0", label="Raise_20")]
        result = compare_template(self.model(), template)
        self.assertEqual(result["status"], "mismatch")
        self.assertEqual(len(result["labelDifferences"]), 1)
        self.assertEqual(result["cfrPathsAbsentInTemplate"], ["0.0.0"])

    def test_ledger_mismatch_is_not_silently_fixed(self):
        template = self.template()
        template["postflopConfigurations"][0]["pot"] = 21
        self.assertEqual(compare_template(self.model(), template)["status"], "mismatch")
        self.assertEqual(template["postflopConfigurations"][0]["pot"], 21)


if __name__ == "__main__":
    unittest.main()
