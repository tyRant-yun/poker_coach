import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assessSolverRangeCapacity,
  solverPositiveComboLimits,
} from "../../runtime/analysis/solver-capacity.ts";
import { buildFlopRangeHandoff } from "../../src/modules/play/preflop-ranges.ts";

const rangeOf = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [String(i), 1]));

test("flop accepts exactly 16 positive combos on both sides and ignores zero weights", () => {
  const ranges = [{ ...rangeOf(16), blocked: 0 }, rangeOf(16)];
  assert.deepEqual(assessSolverRangeCapacity(5, ranges), {
    limit: 16,
    positiveCombos: [16, 16],
    supported: true,
  });
});

test("one extra positive combo on either side rejects the full input without mutation", () => {
  for (const counts of [
    [17, 16],
    [16, 17],
  ]) {
    const ranges = counts.map(rangeOf);
    const before = structuredClone(ranges);
    assert.deepEqual(assessSolverRangeCapacity(5, ranges), {
      limit: 16,
      positiveCombos: counts,
      supported: false,
    });
    assert.deepEqual(ranges, before);
  }
});

test("flop handoff carries the complete range and reports overflow against the product cutoff", () => {
  const deck = [..."23456789TJQKA"].flatMap((rank) =>
    [..."cdhs"].map((suit) => rank + suit),
  );
  const full = Object.fromEntries(
    deck.flatMap((card, i) =>
      deck.slice(i + 1).map((other) => [[card, other].sort().join(""), 1]),
    ),
  );
  const handoff = buildFlopRangeHandoff(
    {
      rootRanges: [full, full],
      nodes: [],
      source: { originalSha256: "a".repeat(64) },
    },
    "b".repeat(64),
    [],
    ["As", "Kd", "2h"],
  );
  const checked = assessSolverRangeCapacity(5, handoff.ranges);
  assert.deepEqual(checked.positiveCombos, handoff.positiveCombos);
  assert.deepEqual(checked.positiveCombos, [1176, 1176]);
  assert.equal(checked.supported, false);
});

test("legacy schemas retain limits and explicit river accepts the declared full-board capacity", () => {
  for (const [version, limit] of [
    [1, solverPositiveComboLimits.river],
    [2, solverPositiveComboLimits.explicitRiver],
    [3, solverPositiveComboLimits.legacyTurn],
    [4, solverPositiveComboLimits.turn],
  ]) {
    assert.equal(
      assessSolverRangeCapacity(version, [rangeOf(limit), rangeOf(1)])
        .supported,
      true,
    );
    assert.equal(
      assessSolverRangeCapacity(version, [rangeOf(limit + 1), rangeOf(1)])
        .supported,
      false,
    );
  }
});
