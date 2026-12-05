import { test } from "node:test";
import assert from "node:assert/strict";
import {
  optimisticAction,
  isAcknowledgedFrame,
} from "../../src/modules/play/optimistic-action.ts";
import type { HandView } from "../../src/modules/play/domain.ts";

const hand = {
  id: "private-hand",
  revision: 4,
  hero: 1,
  actor: 1,
  players: 2,
  street: 0,
  board: [],
  stacks: [500, 950],
  bets: [100, 50],
  active: [true, true],
  pot: 150,
  complete: false,
  heroCards: ["As", "4s"],
  revealed: [[], []],
  events: [],
  legal: [
    { kind: "call", amount: 50 },
    { kind: "raise", min: 200, max: 1000 },
    { kind: "fold" },
  ],
} as unknown as HandView;

test("optimistic own actions preserve public information and authoritative state", () => {
  const original = structuredClone(hand);
  const call = optimisticAction(hand, { kind: "call" });
  assert.deepEqual(call.view.stacks, [500, 900]);
  assert.deepEqual(call.view.bets, [100, 100]);
  assert.equal(call.view.pot, 200);
  const raise = optimisticAction(hand, { kind: "raise" }, 300);
  assert.equal(raise.view.stacks[1], 700);
  assert.equal(raise.view.pot, 400);
  assert.equal(raise.view.bets[1], 300);
  const fold = optimisticAction(hand, { kind: "fold" });
  assert.equal(fold.view.active[1], false);
  for (const f of [call, raise, fold]) {
    assert.equal(f.view.complete, false);
    assert.deepEqual(f.view.board, []);
    assert.deepEqual(f.view.revealed, [[], []]);
    assert.deepEqual(f.view.events, []);
    assert.deepEqual(f.view.legal, []);
    assert.equal(f.view.actor, null);
    assert.equal(f.view.revision, 4);
  }
  assert.deepEqual(hand, original);
  assert.throws(() => optimisticAction(hand, { kind: "raise" }, 199));
  assert.throws(() => optimisticAction(hand, { kind: "raise" }, NaN));
  assert.throws(() =>
    optimisticAction({ ...hand, actor: 0 }, { kind: "call" }),
  );
  const short = optimisticAction(
    { ...hand, stacks: [500, 25] },
    { kind: "call" },
  );
  assert.equal(short.view.stacks[1], 0);
  assert.equal(short.view.pot, 175);
});

test("only the just acknowledged Hero frame skips its duplicate delay", () => {
  const f = optimisticAction(hand, { kind: "call" });
  f.view.events = [{ actor: 1, kind: "call", street: 0 }];
  const acknowledged = { actor: 1, actionCount: 1 };
  assert.equal(isAcknowledgedFrame(f, acknowledged), true);
  assert.equal(isAcknowledgedFrame({ ...f, actor: 0 }, acknowledged), false);
  assert.equal(
    isAcknowledgedFrame({ ...f, kind: "board-dealt" }, acknowledged),
    false,
  );
  assert.equal(
    isAcknowledgedFrame(f, { ...acknowledged, actionCount: 3 }),
    false,
  );
  assert.equal(isAcknowledgedFrame(f), false);
});
