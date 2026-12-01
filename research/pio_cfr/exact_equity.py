"""Exact preflop all-in arithmetic; no claim about the CFR policy codec.

The installed table is an input with explicit identity, not bundled source.
Counts are checked combinatorially; actual outcomes need engine/enumerator
evidence separately, because conservation alone cannot verify who wins.
"""
from __future__ import annotations

from fractions import Fraction
import hashlib
import math
from pathlib import Path
import struct

from .oracle import hand_class

BOARDS_PER_PAIR = math.comb(48, 5)


class EquityCounts:
    def __init__(self, path, classes, hands):
        self.path = Path(path)
        raw = self.path.read_bytes()
        if len(raw) != 2 * 169 * 169 * 8:
            raise ValueError("unexpected preflop count-table length")
        numbers = struct.unpack("<57122d", raw)
        if any(not math.isfinite(v) or v < 0 or v != int(v) for v in numbers):
            raise ValueError("count-table entries must be finite nonnegative integers")
        self.counts = tuple(int(v) for v in numbers[:28561])
        self.ties = tuple(int(v) for v in numbers[28561:])
        self.sha256 = hashlib.sha256(raw).hexdigest()
        self.classes = list(classes)
        if len(classes) != 169 or len(set(classes)) != 169:
            raise ValueError("169 distinct class labels required")
        cards = [r + s for r in "23456789TJQKA" for s in "cdhs"]
        self.groups = {c: [] for c in classes}
        masks = set()
        for hand in hands:
            label = hand_class(hand)
            mask = (1 << cards.index(hand[:2])) | (1 << cards.index(hand[2:]))
            if mask in masks:
                raise ValueError("duplicate private combo")
            masks.add(mask)
            self.groups[label].append(mask)
        if len(masks) != 1326 or any(len(self.groups[c]) != (6 if len(c) == 2 else 4 if c.endswith("s") else 12) for c in classes):
            raise ValueError("complete6/4/12 combo groups required")
        self.compatible = []
        for i, hero in enumerate(classes):
            for j, villain in enumerate(classes):
                actual = sum(not (a & b) for a in self.groups[hero] for b in self.groups[villain])
                ij, ji = i * 169 + j, j * 169 + i
                if self.ties[ij] != self.ties[ji]:
                    raise ValueError(f"tie asymmetry at {hero}/{villain}")
                if self.counts[ij] + self.counts[ji] + self.ties[ij] != actual * BOARDS_PER_PAIR:
                    raise ValueError(f"incompatible count conservation at {hero}/{villain}")
                self.compatible.append(actual)

    def equity(self, hero, opponent_numerators):
        """Per-combo range weights, with shared denominator cancelling exactly."""
        if len(opponent_numerators) != 169 or any(type(v) is not int or v < 0 for v in opponent_numerators):
            raise ValueError("169 nonnegative integer range numerators required")
        i = self.classes.index(hero) if isinstance(hero, str) else hero
        if not 0 <= i < 169:
            raise ValueError("hero class outside table")
        numerator = denominator = 0
        for j, weight in enumerate(opponent_numerators):
            ij, ji = i * 169 + j, j * 169 + i
            numerator += weight * (2 * self.counts[ji] + self.ties[ij])
            denominator += weight * 2 * (self.counts[ij] + self.counts[ji] + self.ties[ij])
        return Fraction(numerator, denominator) if denominator else None

    def compatibility_mass(self, hero, opponent_numerators):
        i = self.classes.index(hero) if isinstance(hero, str) else hero
        return sum(w * self.compatible[i * 169 + j] for j, w in enumerate(opponent_numerators))

    def decision_sign_bound(self, hero, opponent_numerators, stack, committed, dead=0, relative_bits=23):
        """Exact sign interval for a specified independent relative-weight box.

        This bounds perturbations of the model inputs, not a closed-source
        engine's internal arithmetic or the correctness of the source ranges.
        """
        if len(opponent_numerators) != 169 or any(type(v) is not int or v < 0 for v in opponent_numerators):
            raise ValueError("169 nonnegative integer range numerators required")
        if not 0 <= committed <= stack or dead < 0 or type(relative_bits) is not int or not 1 <= relative_bits <= 53:
            raise ValueError("invalid decision sign interval")
        i = self.classes.index(hero) if isinstance(hero, str) else hero
        center = absolute = 0
        pot, cost = 2 * stack + dead, stack - committed
        for j, weight in enumerate(opponent_numerators):
            ij, ji = i * 169 + j, j * 169 + i
            coefficient = pot * (2 * self.counts[ji] + self.ties[ij]) - 2 * cost * (self.counts[ij] + self.counts[ji] + self.ties[ij])
            term = weight * coefficient
            center += term
            absolute += abs(term)
        lower, upper = center * (1 << relative_bits) - absolute, center * (1 << relative_bits) + absolute
        return dict(relativeWeightPerturbation=f"1/{1 << relative_bits}", lowerNumerator=str(lower),
                    upperNumerator=str(upper), signStable=lower > 0 or upper < 0,
                    interpretation="sign under explicit independent relative range-weight perturbations; not engine-error bound")


def call_vs_fold(equity, stack, committed, dead=0, rake=Fraction(0)):
    """Decision-point incremental payoff, with fold exactly0 by definition."""
    if not isinstance(equity, Fraction) or not 0 <= equity <= 1:
        raise ValueError("exact equity fraction required")
    if any(type(value) is not int for value in (stack, committed, dead)) or not isinstance(rake, (int, Fraction)):
        raise ValueError("exact integer/Fraction payoff inputs required")
    rake = Fraction(rake)
    if not 0 <= committed <= stack or dead < 0 or rake < 0 or rake >= 2 * stack + dead:
        raise ValueError("invalid all-in payoff inputs")
    return equity * (2 * stack + dead - rake) - (stack - committed)


def exact_reach(model):
    """Rebuild the existing u16 hypothesis with integer products, not floats."""
    result = {}
    by_index = {node["index"]: node for node in model["nodes"]}
    if len(by_index) != len(model["nodes"]):
        raise ValueError("duplicate exact-range node")
    for node in model["nodes"]:
        parent = by_index.get(node["parentIndex"])
        if parent is None:
            if node["path"] != "0" or result:
                raise ValueError("missing exact-range ancestor")
            result[node["index"]] = dict(numerators=[[1] * 169, [1] * 169], denominators=[1, 1])
            continue
        old = result[parent["index"]]
        nums = [row.copy() for row in old["numerators"]]
        dens = old["denominators"].copy()
        raw = parent["strategy"]["rawU16"]
        if any(len(row) != 169 or any(type(v) is not int or not 0 <= v <= 65535 for v in row) for row in raw):
            raise ValueError("invalid source u16 vectors")
        residual = [65535 - sum(row[c] for row in raw) for c in range(169)]
        if min(residual) < 0:
            raise ValueError("source preflop hypothesis overflows")
        actions = [*raw, residual]
        if len(actions) != parent["children"]:
            raise ValueError("source action dimensions")
        actor = parent["actor"]
        chosen = actions[node["childIndex"]]
        nums[actor] = [a * b for a, b in zip(nums[actor], chosen)]
        dens[actor] *= 65535
        result[node["index"]] = dict(numerators=nums, denominators=dens)
    return result


def rational(value):
    return dict(numerator=str(value.numerator), denominator=str(value.denominator), approximate=float(value))
