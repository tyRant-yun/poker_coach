import copy
import json
from pathlib import Path
import tempfile
import unittest

from test_legacy import sample
from research.pio_cfr.oracle import compare_upi, hand_class, public_lines
from research.pio_cfr.recovery import recover_file


class OracleTests(unittest.TestCase):
    def setUp(self):
        cards = [r + s for r in '23456789TJQKA' for s in 'cdhs']
        hands = [a+b for i,a in enumerate(cards) for b in cards[:i]]
        classes = sorted({hand_class(h) for h in hands})
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'fixture.cfr';source.write_bytes(sample())
            out=Path(directory)/'bundle';self.manifest=recover_file(source,out,classes)
            self.model=json.loads((out/'preflop-candidates.json').read_text())
        lines=public_lines(self.model);nodes=[]
        for n in self.model['nodes']:
            ref=dict(id=lines[n['path']],kind={0:'OOP_DEC',1:'IP_DEC',2:'SPLIT_NODE',3:'END_NODE'}[n['kind']],board=[],potRaw=n['contributions'])
            if 'strategy' in n:
                child=sorted([c for c in self.model['nodes'] if c['parentIndex']==n['index']],key=lambda c:c['childIndex'])
                ref['children']=[lines[c['path']] for c in child]
                ci=[classes.index(hand_class(h)) for h in hands]
                ref['strategy']=[[row[i] for i in ci] for row in n['strategy']['probabilities']]
                ref['rangeOOP']=[n['candidateReachFactorsByClass'][0][i] for i in ci]
                ref['rangeIP']=[n['candidateReachFactorsByClass'][1][i] for i in ci]
            nodes.append(ref)
        self.reference=dict(sourceSha256=self.manifest['sourceSha256'],status='exported-fixture',synthetic=True,handOrder=hands,effectiveStackRaw='1000',nodes=nodes)

    def test_matching_fixture_never_becomes_independent_evidence(self):
        r=compare_upi(self.manifest,self.model,self.reference)
        self.assertEqual(r['status'],'matched-scoped-frequency-check')
        self.assertFalse(r['frequencyAgreementVerified'])
        self.assertFalse(r['admittedToProduct'])

    def test_action_order_is_matched_by_public_child_id(self):
        ref=copy.deepcopy(self.reference)
        for n in ref['nodes']:
            if 'strategy' in n:
                n['children'].reverse();n['strategy'].reverse()
        self.assertEqual(compare_upi(self.manifest,self.model,ref)['status'],'matched-scoped-frequency-check')

    def test_same_file_identity_is_required(self):
        ref=copy.deepcopy(self.reference);ref['sourceSha256']='different'
        with self.assertRaisesRegex(ValueError,'SHA'):
            compare_upi(self.manifest,self.model,ref)

    def test_frequency_error_and_ledger_error_are_exposed(self):
        ref=copy.deepcopy(self.reference);ref['nodes'][0]['strategy'][0][0]=.9;ref['nodes'][0]['potRaw']=[10,0,0]
        r=compare_upi(self.manifest,self.model,ref)
        self.assertEqual(r['status'],'mismatch')
        self.assertEqual(r['frequencyMismatches'],1)
        self.assertEqual(len(r['structuralDifferences']),1)


if __name__=='__main__':unittest.main()
