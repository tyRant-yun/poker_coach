import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rangeStepView,
  rangeStepLabel,
} from "../../src/modules/play/range-step-view.ts";
import { heroPossibleRange } from "../../src/modules/play/hero-range-model.ts";
import type {
  BotRangeEvidence,
  BotRangeSnapshot,
  ReviewNode,
  ReviewReport,
} from "../../src/modules/play/review.ts";
import type { HandView } from "../../src/modules/play/domain.ts";

const evidence: BotRangeEvidence = {
  provider: "hu-cfr-reference/0.5",
  status: "available",
};
function snapshot(
  weights: Record<string, number>,
  board: string[] = [],
  kind: BotRangeSnapshot["kind"] = "action",
): BotRangeSnapshot {
  return {
    kind,
    sequence: 0,
    street: board.length ? board.length - 2 : 0,
    board,
    combos: Object.keys(weights).filter((c) => weights[c] > 0),
    weights,
  };
}

test("per-step probability uses incoming mass, not positive-combo counts or normalized reach", () => {
  const before = snapshot({ AcAd: 0.5, KcKd: 0.2 }),
    after = snapshot({ AcAd: 0.25, KcKd: 0.05 });
  const step = rangeStepView([before, after], 1, evidence);
  assert.equal(step.actionFrequencies!.AcAd, 0.5);
  assert.equal(step.actionFrequencies!.KcKd, 0.25);
  assert.ok(Math.abs(step.retainedFrequency! - 0.3 / 0.7) < 1e-12);
  assert.equal(
    step.removedByAction,
    0,
    "both combos remain even though neither chooses this action 100%",
  );
});

test("new board blockers are removed before the action-frequency denominator", () => {
  const before = snapshot({ AcAd: 1, KcKd: 1, QcQd: 1 }, [], "prior");
  const after = snapshot({ KcKd: 0.5, QcQd: 0.25 }, ["Ac", "7h", "8s"]);
  const step = rangeStepView([before, after], 1, evidence);
  assert.equal(step.boardRemoved, 1);
  assert.equal(step.removedByAction, 0);
  assert.equal(step.retainedFrequency, 0.375);
  assert.equal(step.actionFrequencies!.AcAd, undefined);
  const board = rangeStepView(
    [before, snapshot({ KcKd: 1, QcQd: 1 }, after.board, "board")],
    1,
    evidence,
  );
  assert.equal(board.retainedFrequency, 2 / 3);
  assert.equal(board.actionFrequencies, undefined);
});

test("zero-frequency exclusions differ from prior zero reach and rescaling is not treated as probability", () => {
  const before = snapshot({ AcAd: 0.4, KcKd: 0.2 }),
    after = snapshot({ AcAd: 0.1 });
  const step = rangeStepView([before, after], 1, evidence);
  assert.equal(step.actionFrequencies!.KcKd, 0);
  assert.equal(step.actionFrequencies!.QcQd, undefined);
  assert.equal(step.removedByAction, 1);
  const rescaled = rangeStepView([before, snapshot({ AcAd: 1 })], 1, evidence);
  assert.equal(rescaled.retainedFrequency, undefined);
  const invalidBoard = rangeStepView(
    [before, snapshot({ AcAd: 0.2, KcKd: 0.1 }, [], "board")],
    1,
    evidence,
  );
  assert.equal(invalidBoard.retainedFrequency, undefined);
});

test("legacy support-only mixed snapshots do not become unit probabilities", () => {
  const prior = snapshot({ AcAd: 1, KcKd: 1 }, [], "prior");
  const legacy: BotRangeSnapshot = {
    kind: "action",
    sequence: 0,
    street: 0,
    board: [],
    combos: ["AcAd"],
  };
  const mixed = rangeStepView([prior, legacy], 1, evidence);
  assert.equal(mixed.weights, undefined);
  assert.equal(mixed.retainedFrequency, undefined);
  const deterministic = rangeStepView([prior, legacy], 1, {
    ...evidence,
    provider: "baseline-heuristic/1",
  });
  assert.equal(deterministic.actionFrequencies!.KcKd, 0);
  assert.equal(deterministic.retainedFrequency, 0.5);
});

test("step labels bind exact public action and current blind and do not invent old call costs or future actions", () => {
  const hand = {
    hero: 0,
    players: 2,
    events: [
      { actor: 1, street: 1, kind: "raise", amount: 237 },
      { actor: 0, street: 1, kind: "call" },
    ],
  } as HandView;
  const first = {
    kind: "action",
    sequence: 0,
    street: 1,
    board: ["Ac", "7h", "8s"],
    combos: [],
  } as BotRangeSnapshot;
  assert.match(rangeStepLabel(first, hand, 2, 150), /Bot 下注至 1.58 bb/);
  assert.match(
    rangeStepLabel({ ...first, sequence: 1 }, hand, 2, 150),
    /Hero 跟注$/,
  );
  assert.match(
    rangeStepLabel({ ...first, sequence: 1 }, hand, 1, 150),
    /原动作未保存/,
  );
  const preflop = {
    ...hand,
    events: [{ actor: 1, street: 0, kind: "call" }],
  } as HandView;
  assert.match(
    rangeStepLabel({ ...first, street: 0 }, preflop, 1, 100),
    /limp/,
  );
});

test("Hero possible range matches its declared model and never consumes current or future actions", () => {
  const report = {
    preflopFlow: [
      {
        sequence: 0,
        actor: 0,
        action: "call",
        modelledHero: true,
        weights: { AcAd: 0.5, KcKd: 0.0001 },
      },
      {
        sequence: 2,
        actor: 0,
        action: "future",
        modelledHero: true,
        weights: { QcQd: 1 },
      },
    ],
  } as unknown as ReviewReport;
  const node = {
    sequence: 2,
    board: ["7h", "8s", "9c"],
    heroRangeModel: "same-bot-preflop",
  } as ReviewNode;
  assert.deepEqual(heroPossibleRange(report, node, 0).weights, {
    AcAd: 0.5,
    KcKd: 0.0001,
  });
  assert.equal(
    heroPossibleRange({ ...report, preflopFlow: [] }, node, 0).weights,
    undefined,
  );
  const uniform = heroPossibleRange(
    report,
    { ...node, heroRangeModel: "uniform-public" },
    0,
  ).weights!;
  assert.equal(Object.keys(uniform).length, 1176);
  assert.equal(uniform.AcAd, 1);
  assert.equal(
    heroPossibleRange(report, { ...node, heroRangeModel: undefined }, 0)
      .weights,
    undefined,
  );
});
