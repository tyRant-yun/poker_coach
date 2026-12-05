import { test } from "node:test";
import assert from "node:assert/strict";
import { fixedPreflopComparison } from "../../src/modules/play/preflop-comparison.ts";
import {
  decisionAdvice,
  reportSummary,
} from "../../src/modules/play/feedback.ts";
import type {
  ReviewNode,
  ReviewReport,
} from "../../src/modules/play/review.ts";

test("fixed table keeps mixed frequencies and cannot manufacture EV", () => {
  const result = fixedPreflopComparison({
    origin: "cfr-preflop",
    reason: null,
    distribution: [
      [{ kind: "raise", amount: 800 }, 0.25],
      [{ kind: "call" }, 0.75],
    ],
  });
  assert.equal(result.status, "completed");
  assert.equal(result.referenceStrategy![0].frequency, 0.25);
  assert.equal(result.gapBb, undefined);
  assert.equal(result.actions, undefined);
  assert.match(decisionAdvice(result as ReviewNode).title, /固定范围表/);
});

test("off-tree or frozen fallback is not promoted into a reference table", () => {
  for (const origin of [undefined, "frozen-core", "legal-safe"]) {
    const result = fixedPreflopComparison({
      origin,
      distribution: [[{ kind: "raise", amount: 800 }, 1]],
    });
    assert.equal(result.status, "unsupported");
    assert.equal(result.referenceStrategy, undefined);
  }
  assert.equal(
    fixedPreflopComparison({ origin: "cfr-preflop", reason: "off-tree" })
      .status,
    "unsupported",
  );
  assert.throws(
    () =>
      fixedPreflopComparison({
        origin: "cfr-preflop",
        distribution: [[{ kind: "call" }, 0.3]],
      }),
    /频率无效/,
  );
});

test("historical preflop rollout cannot score or recommend its sample winner", () => {
  const node = {
    street: 0,
    sequence: 0,
    marked: false,
    status: "completed",
    gapBb: 3.5,
    estimate: {
      samples: 128,
      model: "fixed-policy",
      sourceHash: "old",
      gapLowBb: 3,
      gapHighBb: 4,
    },
    actions: [
      { action: "Raise(8000)", frequency: 0, evBb: 3.5 },
      { action: "call", frequency: 1, evBb: -1 },
    ],
  } as ReviewNode;
  assert.equal(reportSummary({ nodes: [node] } as ReviewReport).evaluated, 0);
  assert.equal(reportSummary({ nodes: [node] } as ReviewReport).estimated, 1);
  assert.match(decisionAdvice(node).title, /不再用于判错/);
  assert.doesNotMatch(decisionAdvice(node).title, /8000/);
});
