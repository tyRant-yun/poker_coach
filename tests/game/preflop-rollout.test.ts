import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReviewInput } from "../../src/modules/play/review.ts";
import type { HandView } from "../../src/modules/play/domain.ts";
import { Rules } from "../../runtime/game/rules.ts";
import { BotRegistry } from "../../runtime/bots/registry.ts";
import { evaluatePreflopActions } from "../../runtime/game/preflop-rollout.ts";

async function fixture(dealer = 1): Promise<ReviewInput> {
  const rules = new Rules();
  try {
    const cards = [..."23456789TJQKA"].flatMap((r) =>
      [..."cdhs"].map((s) => r + s),
    );
    const holes = ["Ac", "Ad", "7c", "2h"];
    const state = await rules.replay({
      players: 2,
      deck: [...holes, ...cards.filter((c) => !holes.includes(c))],
      actions: [],
      stacks: [200, 200],
    });
    const mapping = [1 - dealer, dealer];
    const physical = <T>(v: T[]) => [
      v[mapping.indexOf(0)],
      v[mapping.indexOf(1)],
    ];
    const snapshot: HandView = {
      ...state,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      revision: 0,
      number: 1,
      hero: dealer,
      heroCards: ["7c", "2h"],
      actor: dealer,
      stacks: physical(state.stacks),
      bets: physical(state.bets),
      active: physical(state.active),
      payoffs: physical(state.payoffs),
      revealed: [[], []],
      marks: [],
      decisions: [],
      // Short actual stacks are represented through SNG, never by scaling 100BB ranges.
      sng: {
        version: "sng/1",
        level: 1,
        smallBlind: 50,
        bigBlind: 100,
        startingStacks: [200, 200],
        priorWins: [0, 0],
        status: "playing",
        wins: [0, 0],
        handsPlayed: 0,
      },
      ...(dealer === 0
        ? {
            session: {
              version: "seating/1" as const,
              sessionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              handIndex: 1,
              mode: "fixed" as const,
              fixedPosition: 0,
              dealerSeat: 0,
              heroSeat: 0,
              playerIds: ["a", "b"],
              botId: "baseline-heuristic/1" as const,
              positions: ["BTN/SB", "BB"],
            },
          }
        : {}),
    };
    return {
      root: snapshot,
      snapshot,
      prefix: [],
      sequence: 0,
      chosen: { actor: dealer, kind: "fold" },
    };
  } finally {
    rules.close();
  }
}

test("BB facing a limp receives a real check EV and raise alternatives", async () => {
  const input = await fixture(1);
  const rules = new Rules();
  try {
    const holes = ["Ac", "Ad", "7c", "2h"];
    const deck = [
      ...holes,
      ...[..."23456789TJQKA"]
        .flatMap((r) => [..."cdhs"].map((s) => r + s))
        .filter((c) => !holes.includes(c)),
    ];
    const state = await rules.replay({
      players: 2,
      deck,
      actions: [{ actor: 1, kind: "call" }],
      stacks: [200, 200],
    });
    const snapshot = {
      ...input.snapshot,
      ...state,
      hero: 0,
      heroCards: ["Ac", "Ad"],
      revealed: [[], []],
    };
    const result = await evaluatePreflopActions({
      input: {
        ...input,
        snapshot,
        sequence: 1,
        chosen: { actor: 0, kind: "check" },
      },
      opponentWeights: { "7c2h": 1 },
      provider: "baseline-heuristic/1",
      samples: 16,
      maxSeconds: 30,
    });
    assert(
      Number.isFinite(result.actions.find((a) => a.action === "check")?.evBb),
    );
    assert.equal(result.actions[result.chosenIndex].action, "check");
    assert(result.actions.some((a) => a.action.startsWith("Raise ")));
    assert(
      !result.actions.some((a) => a.action === "call"),
      "BB check must not be relabelled as limp/call",
    );
  } finally {
    rules.close();
  }
});

test("real PokerKit common-deal rollouts preserve sunk origin and physical seats; hidden/revealed data is not observed", async () => {
  const input = await fixture(0);
  const original = BotRegistry.prototype.decide;
  let observations = 0;
  BotRegistry.prototype.decide = async function (id, request, reference) {
    observations++;
    assert.equal(request.budgetMs, 300);
    assert.equal(request.dealerSeat, 0);
    assert.equal(request.ownCards.length, 2);
    assert.equal(
      new Set([...request.ownCards, ...request.board]).size,
      request.ownCards.length + request.board.length,
    );
    assert.equal("holes" in request, false);
    assert.equal("deck" in request, false);
    if (request.actor === 0) assert.deepEqual(request.ownCards, ["7c", "2h"]);
    else assert.deepEqual(new Set(request.ownCards), new Set(["Ac", "Ad"]));
    return original.call(this, id, request, reference);
  };
  try {
    const options = {
      input,
      opponentWeights: { AcAd: 1, "7cAs": 9999 },
      provider: "baseline-heuristic/1",
      samples: 16,
      maxSeconds: 30,
    };
    const first = await evaluatePreflopActions(options);
    assert.equal(first.samples, 16);
    assert(observations > 16);
    assert.equal(first.actions.find((a) => a.action === "fold")!.evBb, 0);
    assert.equal(
      first.actions.find((a) => a.action === "fold")!.standardErrorBb,
      0,
    );
    assert(
      first.actions.every(
        (a) => Number.isFinite(a.evBb) && a.evBb >= -1.5 && a.evBb <= 2.5,
      ),
    );
    assert(first.pairedGap.lowBb <= first.pairedGap.estimateBb);
    assert(first.pairedGap.highBb >= first.pairedGap.estimateBb);
    assert(first.actions.reduce((v, a) => v + a.frequency, 0) <= 1);
    assert.match(first.model, /finite-menu/);
    const altered = structuredClone(input);
    altered.snapshot.revealed = [
      ["Ks", "Kh"],
      ["Qs", "Qh"],
    ];
    altered.snapshot.trainingRevealed = [
      ["Js", "Jh"],
      ["Ts", "Th"],
    ];
    assert.deepEqual(
      await evaluatePreflopActions({ ...options, input: altered }),
      first,
    );
  } finally {
    BotRegistry.prototype.decide = original;
  }
});

test("zero compatible range, cancellation, invalid prefix ledger and provider fallback reject without publishing estimates", async () => {
  const input = await fixture();
  const base = {
    input,
    opponentWeights: { AcAd: 1 },
    provider: "baseline-heuristic/1",
    samples: 16,
  };
  await assert.rejects(
    evaluatePreflopActions({ ...base, opponentWeights: { "7cAs": 1 } }),
    /zero-compatible/,
  );
  await assert.rejects(
    evaluatePreflopActions({ ...base, cancelled: () => true }),
    /cancelled/,
  );
  await assert.rejects(
    evaluatePreflopActions({ ...base, samples: 1 }),
    /invalid-budget/,
  );
  await assert.rejects(
    evaluatePreflopActions({ ...base, maxSeconds: Number.MIN_VALUE }),
    /insufficient-complete/,
  );
  const wrong = structuredClone(input);
  wrong.snapshot.pot++;
  await assert.rejects(
    evaluatePreflopActions({ ...base, input: wrong }),
    /ledger-mismatch/,
  );
  await assert.rejects(
    evaluatePreflopActions({ ...base, provider: "missing-provider" }),
    /provider-failed/,
  );
});

test("an observed preflop all-in prefix is replayed and paired uncertainty remains when chosen is the sample winner", async () => {
  const input = await fixture();
  const rules = new Rules();
  try {
    const holes = ["Ac", "Ad", "7c", "2h"];
    const deck = [
      ...holes,
      ...[..."23456789TJQKA"]
        .flatMap((r) => [..."cdhs"].map((s) => r + s))
        .filter((c) => !holes.includes(c)),
    ];
    const prior = { actor: 1, kind: "raise" as const, amount: 200 };
    const state = await rules.replay({
      players: 2,
      deck,
      actions: [prior],
      stacks: [200, 200],
    });
    Object.assign(input.snapshot, state, { hero: 0, heroCards: ["Ac", "Ad"] });
    input.sequence = 1;
    input.prefix = [prior];
    input.chosen = { actor: 0, kind: "call" };
    const result = await evaluatePreflopActions({
      input,
      opponentWeights: { "7c2h": 1 },
      provider: "baseline-heuristic/1",
      samples: 16,
    });
    assert.deepEqual(
      result.actions.map((a) => a.action),
      ["fold", "call"],
    );
    assert.equal(result.actions[0].evBb, 0);
    assert(result.actions[1].evBb >= -1 && result.actions[1].evBb <= 3);
    assert(result.pairedGap.highBb >= result.pairedGap.estimateBb);
    let probes = 0;
    await assert.rejects(
      evaluatePreflopActions({
        input,
        opponentWeights: { "7c2h": 1 },
        provider: "baseline-heuristic/1",
        samples: 16,
        cancelled: () => ++probes > 5,
      }),
      /cancelled/,
    );
  } finally {
    rules.close();
  }
});
