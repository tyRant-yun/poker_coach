import unittest
from fractions import Fraction
from itertools import combinations

from research.pio_cfr.hand_trace import CARDS
from research.pio_cfr.suit_prior_stability import total_variation
from research.pio_cfr.turn_chance_audit import hero_probabilities, probabilities


class TurnChanceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pairs = list(combinations(range(52), 2))
        cls.hands = [CARDS[b]+CARDS[a] for a, b in cls.pairs]
        cls.board = [CARDS.index(c) for c in ("As", "Ah", "Ad")]

    def test_uniform_unknown_private_cards_give_uniform_public_turn(self):
        row = [int(not set(pair).intersection(self.board)) for pair in self.pairs]
        _, chance = probabilities([row, row], self.pairs, self.board)
        self.assertEqual(len(chance), 49)
        self.assertEqual(set(chance.values()), {Fraction(1, 49)})
        hero = hero_probabilities([row, row], self.pairs, self.hands, self.board, "3c2c", 0)
        positive = [Fraction(p) for p in hero["probabilities"].values() if Fraction(p)]
        self.assertEqual(len(positive), 47)
        self.assertEqual(set(positive), {Fraction(1, 47)})

    def test_fixed_four_private_cards_leave_45_equiprobable_turns(self):
        rows = [[int(h == hero) for h in self.hands] for hero in ("3c2c", "5c4c")]
        _, chance = probabilities(rows, self.pairs, self.board)
        self.assertEqual(sum(p > 0 for p in chance.values()), 45)
        self.assertEqual({p for p in chance.values() if p}, {Fraction(1, 45)})
        for card in ("2c", "3c", "4c", "5c"):
            self.assertEqual(chance[CARDS.index(card)], 0)

    def test_impossible_private_pair_is_explicitly_unavailable(self):
        row = [int(h == "3c2c") for h in self.hands]
        with self.assertRaisesRegex(ValueError, "zero compatible"):
            probabilities([row, row], self.pairs, self.board)

    def test_tv_identical_and_disjoint_joint_priors(self):
        pairs = [(0, 1), (2, 3), (4, 5)]
        a = [[1, 0, 0], [0, 1, 0]]
        b = [[1, 0, 0], [0, 0, 1]]
        self.assertEqual(total_variation(a, a, pairs)[0], 0)
        self.assertEqual(total_variation(a, b, pairs)[0], 1)

    def test_tv_partial_overlap_has_known_exact_distance(self):
        pairs = [(0, 1), (2, 3), (4, 5)]
        a = [[1, 0, 0], [0, 1, 3]]
        b = [[7, 0, 0], [0, 1, 1]]
        self.assertEqual(total_variation(a, b, pairs)[0], Fraction(1, 4))


if __name__ == "__main__":
    unittest.main()
