import { test } from "node:test";
import assert from "node:assert/strict";
import {
  distributionSegments,
  summarizeRange,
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
