import { test } from "node:test";
import assert from "node:assert/strict";
import { standardHeroRange } from "../../src/modules/play/standard-hero-range.ts";
import { heroPossibleRange } from "../../src/modules/play/hero-range-model.ts";
import { canonicalCombo } from "../../src/modules/play/strategy.ts";
import type {
  ReviewInput,
  ReviewNode,
  ReviewReport,
} from "../../src/modules/play/review.ts";
import { strategyFixture } from "../helpers/strategy-fixture.ts";

function input(): ReviewInput {
  return {
    sequence: 1,
    snapshot: {
      players: 2,
      hero: 1,
      stackBb: 100,
      heroCards: ["2c", "7d"],
      board: ["2d", "3h", "4c"],
      events: [
        { actor: 1, street: 0, kind: "call" },
        { actor: 0, street: 0, kind: "raise", amount: 9000 },
      ],
      session: { positions: ["BB", "BTN/SB"] },
    },
  } as ReviewInput;
}
const exact = { allowApproximateDepth: false };
function source(depth = 100) {
  const pack = strategyFixture();
  // Arithmetic-only solver-shaped test input, never imported/accepted by the product.
  pack.source.kind = "solver-export";
  pack.rules.stackCentibb = (depth * 100) as 2000 | 3000 | 5000 | 10000;
  return { pack, hash: `table-${depth}` };
}

test("standard Hero factors use only prior public actions and current blockers, not Hero private cards", () => {
  const r = standardHeroRange(input(), [source()], exact);
  assert.equal(r.status, "available", r.reason);
  assert.equal(r.approximate, false);
  assert.equal(r.weights![canonicalCombo("AsAh")], 0.25);
  assert.equal(r.weights![canonicalCombo("KcKs")], 0.8);
  assert.equal(r.weights![canonicalCombo("2c7d")], undefined);
  const changed = input();
  changed.snapshot.heroCards = ["Ac", "Ad"];
  changed.snapshot.events[1] = { actor: 0, street: 0, kind: "fold" };
  assert.deepEqual(
    standardHeroRange(changed, [source()], exact).weights,
    r.weights,
  );
  const blocked = input();
  blocked.snapshot.board = ["As", "3h", "4c"];
  assert.equal(
    standardHeroRange(blocked, [source()], exact).weights![
      canonicalCombo("AsAh")
    ],
    undefined,
  );
});

test("before Hero first action the standard range is the source prior, not a guessed premium subset", () => {
  const state = input();
  state.sequence = 0;
  assert.deepEqual(
    Object.values(standardHeroRange(state, [source()], exact).weights!),
    [1, 1],
  );
});

test("SNG nearest depth is explicit, uses starting stacks and BB, and cannot be used as an exact solve range", () => {
  const state = input();
  state.snapshot.sng = {
    startingStacks: [6900, 33100],
    bigBlind: 200,
  } as NonNullable<typeof state.snapshot.sng>;
  const r = standardHeroRange(
    state,
    [source(20), source(30), source(50), source(100)],
    { allowApproximateDepth: true },
  );
  assert.equal(r.actualDepthBb, 34.5);
  assert.equal(r.source!.depthBb, 30);
  assert.equal(r.approximate, true);
  assert.equal(
    standardHeroRange(state, [source(30)], exact).status,
    "unavailable",
  );
  const node = {
    heroRangeModel: "standard-reference-preflop",
    heroReference: r,
  } as ReviewNode;
  assert.equal(
    heroPossibleRange({} as ReviewReport, node, 1).weights,
    undefined,
  );
});

test("raise size templates require an explicit opt-in and never change action kind", () => {
  const s = source();
  const n = s.pack.nodes[0];
  n.actions.push({ position: "BTN/SB", kind: "raise", amount: 250 });
  Object.values(n.rows).forEach((row) => {
    row.frequencies = [0.25, 0.5, 0.25];
  });
  const state = input();
  state.snapshot.events[0] = {
    actor: 1,
    street: 0,
    kind: "raise",
    amount: 200,
  };
  const strict = standardHeroRange(state, [s], { allowApproximateDepth: true });
  assert.equal(strict.status, "unavailable");
  assert.equal(strict.canUseActionTemplate, true);
  assert.equal(strict.weights, undefined);
  const template = standardHeroRange(state, [s], {
    allowApproximateDepth: true,
    allowActionTemplate: true,
  });
  assert.equal(template.status, "available", template.reason);
  assert.equal(template.approximate, true);
  assert.equal(template.path[0].amount, 250);
  assert(template.adjustments.some((s) => s.includes("2BB → 模板 2.5BB")));
  const scaled = input();
  scaled.snapshot.sng = {
    startingStacks: [20000, 20000],
    bigBlind: 200,
  } as NonNullable<typeof scaled.snapshot.sng>;
  scaled.snapshot.events[0] = {
    actor: 1,
    street: 0,
    kind: "raise",
    amount: 500,
  };
  assert.equal(standardHeroRange(scaled, [s], exact).approximate, false);
  assert.equal(
    standardHeroRange(
      input(),
      [{ ...s, pack: { ...s.pack, nodes: [] } }],
      exact,
    ).status,
    "unavailable",
  );
});

test("unknown/low quality/zero reach and multiplayer never become a fabricated standard range", () => {
  const low = source();
  low.pack.nodes[0].validation = {
    status: "low-reach",
    branchProbability: 0.00001,
    minHistoryFrequency: 0.00001,
  };
  assert.equal(standardHeroRange(input(), [low], exact).weights, undefined);
  const zero = source();
  Object.values(zero.pack.nodes[0].rows).forEach(
    (r) => (r.frequencies = [0, 1]),
  );
  assert.equal(standardHeroRange(input(), [zero], exact).weights, undefined);
  const short = input();
  short.snapshot.sng = {
    startingStacks: [100, 19900],
    bigBlind: 100,
  } as NonNullable<typeof short.snapshot.sng>;
  assert.equal(
    standardHeroRange(short, [source(20), source(100)], {
      allowApproximateDepth: true,
    }).weights,
    undefined,
  );
  const multi = input();
  multi.snapshot.players = 6;
  assert.equal(standardHeroRange(multi, [source()], exact).weights, undefined);
  assert.equal(standardHeroRange(input(), [], exact).weights, undefined);
});

test("a non-all-in size cannot match the all-in branch of a shallower table", () => {
  const s = source(30);
  s.pack.nodes[0].actions.push({
    position: "BTN/SB",
    kind: "raise",
    amount: 3000,
  });
  Object.values(s.pack.nodes[0].rows).forEach(
    (row) => (row.frequencies = [0.25, 0.5, 0.25]),
  );
  const state = input();
  state.snapshot.sng = {
    startingStacks: [3450, 16550],
    bigBlind: 100,
  } as NonNullable<typeof state.snapshot.sng>;
  state.snapshot.events[0] = {
    actor: 1,
    street: 0,
    kind: "raise",
    amount: 3000,
  };
  for (const allowActionTemplate of [false, true]) {
    const r = standardHeroRange(state, [s], {
      allowApproximateDepth: true,
      allowActionTemplate,
    });
    assert.equal(r.status, "unavailable");
    assert.equal(r.weights, undefined);
  }
});
