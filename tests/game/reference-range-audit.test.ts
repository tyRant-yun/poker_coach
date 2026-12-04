import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  referenceIdentity,
  verifyReferencePackage,
} from "../../runtime/bots/hu-reference-package.ts";
import { replayBotRange } from "../../runtime/bots/review-ranges.ts";
import { queryReference } from "../../runtime/bots/reference-query.ts";
import { huSngReferenceId } from "../../src/modules/play/seating.ts";
import { heroPreflopWeights } from "../../src/modules/play/hero-range-model.ts";
import { probabilityLabel } from "../../src/modules/play/probability-label.ts";
import { decisionAdvice } from "../../src/modules/play/feedback.ts";
import type {
  ReviewNode,
  ReviewReport,
} from "../../src/modules/play/review.ts";

test("near-pure probabilities stay visibly mixed; exact boundaries alone display zero/one", () => {
  assert.equal(probabilityLabel(0.9997100785839628), ">99.9%");
  assert.equal(probabilityLabel(0.00024414435034714275), "<0.1%");
  assert.equal(probabilityLabel(1), "100.0%");
  assert.equal(probabilityLabel(0), "0.0%");
  assert.equal(probabilityLabel(0.8226596475165942), "82.3%");
});
test("Hero preflop hypothesis uses only prior Hero steps, preserves tiny weights, and removes public blockers without adding real holes", () => {
  const flow: NonNullable<ReviewReport["preflopFlow"]> = [
    {
      sequence: 0,
      actor: 0,
      modelledHero: true,
      action: "open",
      weights: { AcAd: 0.7, KcKd: 0.00024414435034714275, AsAh: 0.3 },
    },
    {
      sequence: 1,
      actor: 1,
      modelledHero: false,
      action: "call",
      weights: { AcAd: 0.2 },
    },
    {
      sequence: 3,
      actor: 0,
      modelledHero: true,
      action: "future",
      weights: { AcAd: 1 },
    },
  ];
  assert.deepEqual(heroPreflopWeights(flow, 0, 2, ["As", "6h", "5d"]), {
    AcAd: 0.7,
    KcKd: 0.00024414435034714275,
  });
  assert.equal(heroPreflopWeights(undefined, 0, 2, []), undefined);
  assert.throws(
    () =>
      heroPreflopWeights(
        [{ ...flow[0], weights: undefined, reason: "unavailable" }],
        0,
        2,
        [],
      ),
    /unavailable/,
  );
  assert.throws(
    () =>
      heroPreflopWeights([{ ...flow[0], weights: { AsAh: 1 } }], 0, 2, [
        "As",
        "6h",
        "5d",
      ]),
    /零到达/,
  );
});
test("checkdown advice never presents its preferred overbet as verified multi-street c-bet", () => {
  const advice = decisionAdvice({
    postflopModel: "current-street-with-checkdown",
    reason: "test",
    gapBb: 3,
    actions: [{ action: "Bet(1000)", evBb: 3, frequency: 1 }],
  } as ReviewNode);
  assert.match(advice.title, /简化模型/);
  assert.match(advice.detail, /再加注/);
});
test(
  "both fixed source scenarios and physical seats retain BB pocket-pair/connector call mass rather than thresholding near-pure 3bets",
  { timeout: 45000 },
  async () => {
    const { ownCards: _private, ...golden } = {
      ...JSON.parse(readFileSync("contracts/bot-golden.json", "utf8")),
      contract: "riverline-bot/2",
      startingStacks: [10000, 10000],
    };
    for (const scenario of ["old-limp", "new-no-rake"] as const) {
      const reference = referenceIdentity(scenario, huSngReferenceId);
      const source = JSON.parse(
        readFileSync(
          join(verifyReferencePackage(reference), "base/blueprint.json"),
          "utf8",
        ),
      );
      const bb = source.nodes.find(
        (n: any) =>
          n.actor === "BB" &&
          n.path.length === 1 &&
          n.path[0].kind === "raise" &&
          n.path[0].raiseTo === 250,
      );
      const callIndex = bb.actions.findIndex((a: any) => a.kind === "call");
      for (const dealer of [0, 1]) {
        const first = {
          ...golden,
          actor: dealer,
          dealerSeat: dealer,
          stacks: dealer === 0 ? [9950, 9900] : [9900, 9950],
          bets: dealer === 0 ? [50, 100] : [100, 50],
        };
        const second = {
          ...first,
          sequence: 1,
          actor: 1 - dealer,
          stacks: dealer === 0 ? [9750, 9900] : [9900, 9750],
          bets: dealer === 0 ? [250, 100] : [100, 250],
          pot: 350,
          history: [{ actor: dealer, street: 0, kind: "raise", amount: 250 }],
          legal: [
            { kind: "fold" },
            { kind: "call", amount: 150 },
            { kind: "raise", min: 400, max: 10000 },
          ],
        };
        const result = await replayBotRange({
          provider: huSngReferenceId,
          reference,
          opponent: 1 - dealer,
          deadCards: ["As", "6h", "5d"],
          maxSeconds: 30,
          observations: [
            {
              request: second,
              action: { kind: "call" },
              executed: huSngReferenceId,
            },
          ],
          publicObservations: [
            { request: first, action: { kind: "raise", amount: 250 } },
            { request: second, action: { kind: "call" } },
          ],
        });
        assert.equal(result.status, "available", result.reason);
        assert(result.policyOrigins?.includes("cfr-preflop"));
        assert.deepEqual(result.fallbackReasons, []);
        for (const [hand, combo] of [
          ["99", "9c9d"],
          ["66", "6c6d"],
          ["65s", "6c5c"],
          ["87s", "8c7c"],
        ]) {
          const expected =
            bb.policy.rows[source.classOrder.indexOf(hand)][callIndex];
          assert(
            expected > 0 && expected < 1,
            `${scenario} ${hand}: source itself must be described as mixed`,
          );
          const actual =
            result.weights![combo] ??
            result.weights![combo.slice(2) + combo.slice(0, 2)];
          assert.equal(
            actual,
            expected,
            `${scenario} dealer ${dealer}: ${hand} must retain exact source call mass`,
          );
        }
      }
    }
  },
);

test("carried SNG depth explicitly identifies frozen continuation rather than claiming the 100BB source policy", async () => {
  const request = {
    ...JSON.parse(readFileSync("contracts/bot-golden.json", "utf8")),
    contract: "riverline-bot/2",
    startingStacks: [9500, 10500],
    actor: 0,
    dealerSeat: 1,
    sequence: 1,
    ownCards: ["9c", "9d"],
    stacks: [9400, 10250],
    bets: [100, 250],
    pot: 350,
    history: [{ actor: 1, street: 0, kind: "raise", amount: 250 }],
    legal: [
      { kind: "fold" },
      { kind: "call", amount: 150 },
      { kind: "raise", min: 400, max: 9500 },
    ],
  };
  for (const provider of ["hu-cfr-reference/0.4", huSngReferenceId]) {
    const p = await queryReference(referenceIdentity("old-limp", provider), {
      op: "probabilities",
      request,
    });
    assert.equal(p.reason, "unsupported-depth");
    assert.equal(p.origin, "frozen-core");
    assert.equal(p.provider, provider);
    assert.equal(
      p.distribution.reduce((s: number, [, v]: [unknown, number]) => s + v, 0),
      1,
    );
  }
});
