import { test } from "node:test";
import assert from "node:assert/strict";
import { reportSummary } from "../../src/modules/play/feedback.ts";
import type {
  ReviewNode,
  ReviewReport,
} from "../../src/modules/play/review.ts";

test("both-action report never counts Bot EV as the user's EV assessment; legacy nodes remain Hero", () => {
  const node = (
    sequence: number,
    role?: "hero" | "bot",
    gapBb?: number,
  ): ReviewNode => ({
    sequence,
    actorRole: role,
    street: 3,
    chosen: { actor: role === "bot" ? 1 : 0, kind: "check" },
    marked: false,
    board: [],
    potBb: 1,
    callBb: 0,
    requiredEquity: null,
    betPotFraction: null,
    status: "completed",
    reason: "declared local model",
    gapBb,
  });
  const report: ReviewReport = {
    version: "auto-review/3",
    actionCoverage: "all",
    handId: "test",
    handHash: "test",
    profile: "standard",
    status: "completed",
    updated: "",
    nodes: [node(0, "bot", 100), node(1, "hero", 0.25), node(2, undefined)],
  };
  const summary = reportSummary(report);
  assert.equal(summary.total, 2);
  assert.equal(summary.evaluated, 1);
  assert.equal(summary.unknown, 1);
  assert.equal(summary.priority, 1);
});
