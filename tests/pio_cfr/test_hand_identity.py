from itertools import combinations
import unittest

from research.pio_cfr.hand_identity import infer_pairs, learn_identity, validate_pairs


def observations(pairs, boards):
    return [dict(boardCodes=list(board), zeroMaskHex=hex(sum(1 << i for i, pair in enumerate(pairs)
                                                           if set(pair).intersection(board)))) for board in boards]


class HandIdentityTests(unittest.TestCase):
    def test_arbitrary_column_permutation_is_recovered_without_card_names(self):
        pairs = list(combinations(range(6), 2))
        shuffled = [pairs[(i * 7) % 15] for i in range(15)]
        samples = observations(shuffled, combinations(range(6), 3))
        mapping = infer_pairs(samples, cards=6)
        self.assertEqual(mapping['uniquelyIdentified'], 15)
        self.assertEqual(mapping['bijectionConflicts'], [])
        self.assertEqual([c['candidates'][0] for c in mapping['columns']], list(map(list, shuffled)))

    def test_unseen_cards_remain_ambiguous_instead_of_getting_invented_names(self):
        pairs = list(combinations(range(8), 2))
        samples = observations(pairs, combinations(range(5), 3))
        mapping = infer_pairs(samples, cards=8)
        self.assertEqual(mapping['uniquelyIdentified'], 10)
        self.assertEqual(mapping['ambiguous'], 18)
        self.assertEqual(mapping['candidateGroupSizes'], {1:10, 3:18})
        self.assertEqual(mapping['bijectionConflicts'], [])

    def test_heldout_contradiction_is_reported_not_used_to_relabel(self):
        pairs = list(combinations(range(6), 2))
        training = observations(pairs, combinations(range(6), 3))
        mapping = infer_pairs(training, cards=6)
        heldout = observations(pairs, [(0, 1, 2)])
        heldout[0]['zeroMaskHex'] = hex(int(heldout[0]['zeroMaskHex'],16) ^ 1)
        result = validate_pairs(mapping, heldout)
        self.assertEqual(result['mismatches'], 1)
        self.assertIsNotNone(result['firstMismatch'])
        self.assertEqual(mapping['columns'][0]['candidates'], [[0,1]])

    def test_ambiguous_new_board_predictions_are_not_called_determinate(self):
        pairs = list(combinations(range(8), 2))
        mapping = infer_pairs(observations(pairs, combinations(range(5), 3)), cards=8)
        result = validate_pairs(mapping, observations(pairs, [(0,5,6)]))
        self.assertGreater(result['predictionsStillAmbiguous'], 0)
        self.assertEqual(result['mismatches'], 0)

    def test_duplicate_columns_violate_the_private_pair_bijection(self):
        pairs = list(combinations(range(6), 2));pairs[-1] = pairs[0]
        mapping = infer_pairs(observations(pairs, combinations(range(6), 3)), cards=6)
        self.assertTrue(mapping['bijectionConflicts'])

    def test_mask_cannot_reference_nonexistent_columns(self):
        with self.assertRaisesRegex(ValueError, 'column domain'):
            infer_pairs([dict(boardCodes=[0,1,2],zeroMaskHex=hex(1 << 15))], cards=6)

    def test_repeated_plane_anomaly_prevents_a_consistent_status(self):
        sample=observations(list(combinations(range(52),2)),[(0,1,2)])[0]
        sample.update(source='synthetic',nodeOffset=0,observedZeros=150,allFourZeroMasksEqual=True)
        source=dict(source='synthetic',samples=[sample],repeatedZeroMaskConflicts=0,allCacheNodesChecked=2,
                    allCachePlaneMaskDisagreements=0,allCacheIntersectionZeroCountMismatches=0)
        self.assertEqual(learn_identity([source])['status'],'consistent-partial-code-pair-identification')
        source['allCachePlaneMaskDisagreements']=1
        self.assertEqual(learn_identity([source])['status'],'fingerprint-hypothesis-failed')


if __name__=='__main__':unittest.main()
