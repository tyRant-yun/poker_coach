import { test } from "node:test";
import assert from "node:assert/strict";
import {
  distributionSegments,
  summarizeRange,
  adjacentQuantile,
  quantileLabel,
  segmentAtQuantile,
} from "../../src/modules/analysis/range-distribution.ts";

test("range summaries and distribution area use compatible conditional probabilities", () => {
  const rows = [
    { combo: "AcAd", conditionalProbability: 0.1, equity: 1, evBb: 40 },
    { combo: "2c3d", conditionalProbability: 0.9, equity: 0, evBb: -10 },
    { combo: "AsAh", conditionalProbability: 0, equity: null, evBb: null },
  ];
  const s = summarizeRange(rows);
  assert.equal(s.positiveCombos, 2);
  assert.equal(s.meanEquity, 0.1);
  assert.equal(s.meanEvBb, -5);
  for (const metric of ["equity", "evBb"] as const) {
    const curve = distributionSegments(rows, metric)!;
    assert.equal(curve[0].x0, 0);
    assert.equal(curve.at(-1)!.x1, 1);
    assert(
      Math.abs(
        curve.reduce((n, p) => n + (p.x1 - p.x0) * p.value, 0) -
          (metric === "equity" ? 0.1 : -5),
      ) < 1e-12,
    );
  }
  assert.equal(summarizeRange([]).meanEquity, null);
  assert.equal(summarizeRange([{ ...rows[0], equity: null }]).meanEquity, null);
  assert.equal(
    distributionSegments([{ ...rows[0], evBb: null }], "evBb"),
    null,
  );
  assert.equal(
    summarizeRange(rows.map((r) => ({ ...r, conditionalProbability: 0 })))
      .meanEvBb,
    null,
  );
});

test("exact 100% includes the strongest positive combo even with tiny reach", () => {
  const curve = distributionSegments(
    [
      {
        combo: "QsTd",
        conditionalProbability: 0.99999999,
        equity: 0.8,
        evBb: 1,
      },
      {
        combo: "QhQd",
        conditionalProbability: 0.00000001,
        equity: 1,
        evBb: 10,
      },
      { combo: "6s6d", conditionalProbability: 0, equity: 1, evBb: 20 },
    ],
    "equity",
  )!;
  assert.equal(segmentAtQuantile(curve, 1)?.combo, "QhQd");
  assert.equal(segmentAtQuantile(curve, 0)?.combo, "QsTd");
  assert.equal(quantileLabel(99.999999), ">99.9%");
  assert.equal(quantileLabel(100), "100.0%");
  const withoutQueens = curve.filter((c) => c.combo !== "QhQd");
  assert.equal(
    segmentAtQuantile(withoutQueens, 1)?.combo,
    "QsTd",
    "an excluded value hand cannot be invented at the endpoint",
  );
});

test("one key crosses a hand boundary regardless of interval weight and stops at endpoints", () => {
  const a = [
    { x0: 0, x1: 0.7 },
    { x0: 0.7, x1: 0.70001 },
    { x0: 0.70001, x1: 1 },
  ];
  const b = [
    { x0: 0, x1: 0.4 },
    { x0: 0.4, x1: 1 },
  ];
  const next = adjacentQuantile([a, b], 0.5, 1);
  assert(next > 0.7 && next < 0.70001);
  assert.notEqual(segmentAtQuantile(a, next), segmentAtQuantile(a, 0.5));
  const previous = adjacentQuantile([a, b], next, -1);
  assert(previous >= 0.4 && previous < 0.7);
  assert.equal(adjacentQuantile([a, b], 1, 1), 1);
  assert.equal(adjacentQuantile([a, b], 0, -1), 0);
  assert(adjacentQuantile([a, b], 1, -1) < 1);
  assert.notEqual(
    segmentAtQuantile(a, adjacentQuantile([a, b], 1, -1)),
    segmentAtQuantile(a, 1),
    "End then Left must change the hand immediately",
  );
});
