import { test } from "node:test";
import assert from "node:assert/strict";
import {
  headsUpSeats,
  headsUpTableContext,
} from "../../src/modules/play/heads-up-context.ts";
import { botPostflopConfiguration } from "../../runtime/game/bot-review-input.ts";
import { positions } from "../../src/modules/play/seating.ts";
import type { HandView } from "../../src/modules/play/domain.ts";
import type { ReviewInput } from "../../src/modules/play/review.ts";

function inputFor(
  pair: [string, string],
  rotation: number,
  heroPosition: string,
  street: number,
  pending: number,
): ReviewInput {
  const labels = positions(6).map(
    (_, physical) => positions(6)[(physical + rotation) % 6],
  );
  const seats = pair.map((label) => labels.indexOf(label));
  const hero = labels.indexOf(heroPosition),
    other = seats.find((seat) => seat !== hero)!;
  const view: HandView = {
    id: crypto.randomUUID(),
    revision: 0,
    number: 1,
    players: 6,
    actor: hero,
    street,
    board: ["As", "Kd", "Qh", "Jc", "2s"].slice(0, street + 2),
    stacks: labels.map((_, seat) => (seat === other ? 9000 - pending : 9000)),
    bets: labels.map((_, seat) =>
      seat === other ? 100 + pending : seats.includes(seat) ? 100 : 0,
    ),
    active: labels.map((label) => pair.includes(label)),
    pot: 2200 + pending,
    complete: false,
    payoffs: [0, 0, 0, 0, 0, 0],
    hero,
    heroCards: ["9c", "9h"],
    revealed: [[], [], [], [], [], []],
    marks: [],
    decisions: [],
    version: "unit-test-public-view",
    legal: pending
      ? [
          { kind: "fold" },
          { kind: "call", amount: pending },
          { kind: "raise", min: 100 + pending * 2, max: 9100 },
        ]
      : [{ kind: "check" }, { kind: "raise", min: 200, max: 9100 }],
    events: labels.flatMap((label, actor) =>
      pair.includes(label) ? [] : [{ actor, street: 0, kind: "fold" as const }],
    ),
    session: { positions: labels } as HandView["session"],
  };
  return {
    root: structuredClone(view),
    snapshot: view,
    prefix: [],
    sequence: view.events.length,
    chosen: { actor: hero, kind: "raise", amount: 1234 },
  };
}

test("all 15 sixmax position pairs preserve OOP/IP through rotations, streets, Hero seats and pending bets", () => {
  const labels = positions(6);
  let scenarios = 0;
  for (let first = 0; first < 6; first++)
    for (let second = first + 1; second < 6; second++)
      for (let rotation = 0; rotation < 6; rotation++)
        for (const hero of [labels[first], labels[second]])
          for (const street of [1, 2, 3])
            for (const pending of [0, 200]) {
              const input = inputFor(
                [labels[first], labels[second]],
                rotation,
                hero,
                street,
                pending,
              );
              const c = botPostflopConfiguration(input, { AcAd: 1 });
              assert.deepEqual(
                c.tableContext.solverSeats.map((seat) => seat.position),
                [labels[first], labels[second]],
              );
              assert.equal(c.hero, hero === labels[first] ? 0 : 1);
              assert.equal(c.tableContext.originPlayers, 6);
              assert.equal(c.tableContext.foldedSeats.length, 4);
              assert.equal(
                c.config.pot,
                2200,
                "existing dead money must not be replaced with a HU blind pot",
              );
              assert.equal(c.config.stack, 9000);
              assert.equal(c.tableContext.effectiveStack, c.config.stack);
              assert.equal(
                c.chosen.amount,
                1134,
                "absolute street raise-to must lose only Hero's prior street investment",
              );
              assert.equal(
                Object.keys(c.config.ranges[c.hero]).length,
                street === 1 ? 1176 : street === 2 ? 1128 : 1081,
              );
              assert.equal(c.tableContext.foldedCardRemoval, "not-modelled");
              assert.equal(c.tableContext.objective, "chipEV-local-model");
              scenarios++;
            }
  assert.equal(scenarios, 1080);
});

test("physical seat numbering and the original street actor do not replace original position order", () => {
  const input = inputFor(["UTG", "BTN"], 4, "BTN", 2, 0);
  input.root.actor = input.snapshot.session!.positions.indexOf("SB");
  const c = botPostflopConfiguration(input, { AcAd: 1 });
  assert.equal(c.hero, 1);
  assert.deepEqual(
    c.tableContext.solverSeats.map((s) => s.position),
    ["UTG", "BTN"],
  );
  const bbVsSb = inputFor(["SB", "BB"], 3, "BB", 1, 0);
  assert.equal(
    headsUpSeats(bbVsSb.snapshot).hero,
    1,
    "sixmax SB acts before BB postflop",
  );
});

test("unequal stacks, dead money and uncallable excess are kept at the declared local origin", () => {
  const input = inputFor(["CO", "BTN"], 1, "BTN", 3, 500);
  const hero = input.snapshot.hero;
  input.snapshot.stacks[hero] = 200;
  input.snapshot.legal = [{ kind: "fold" }, { kind: "call", amount: 200 }];
  input.chosen = { actor: hero, kind: "call" };
  const c = botPostflopConfiguration(input, { AcAd: 1 });
  assert.equal(c.config.stack, 200);
  assert.equal(c.config.pot, 2200);
  assert.equal(c.tableContext.pendingWager, 500);
  assert.equal(c.tableContext.uncallableExcess, 300);
  assert.equal(c.prefix.at(-1)?.amount, 200);
  assert.equal(c.prefix.at(-1)?.kind, "all-in");
  input.snapshot.pot += 333;
  assert.equal(botPostflopConfiguration(input, { AcAd: 1 }).config.pot, 2533);
});

test("public source context excludes shown/private cards and copies only the arrived public prefix", () => {
  const input = inputFor(["HJ", "CO"], 0, "HJ", 1, 0);
  input.snapshot.revealed[0] = ["7c", "8c"];
  input.snapshot.heroCards = ["9s", "9d"];
  const c = headsUpTableContext(input.snapshot);
  const serialized = JSON.stringify(c);
  for (const secret of [
    "7c",
    "8c",
    "9s",
    "9d",
    "heroCards",
    "revealed",
    "trainingRevealed",
  ])
    assert.equal(serialized.includes(secret), false, secret);
  input.snapshot.board.push("Jc");
  input.snapshot.events[0].actor = 5;
  assert.equal(c.board.length, 3);
  assert.notEqual(c.publicHistory[0].actor, 5);
});

test("bad position labels, missing seats, inactive Hero, future events and multiway all-ins fail closed", () => {
  const fresh = () => inputFor(["SB", "BTN"], 0, "BTN", 2, 0);
  let input = fresh();
  input.snapshot.session!.positions[0] = "BTN";
  assert.throws(() => headsUpSeats(input.snapshot), /映射无效/);
  input = fresh();
  input.snapshot.session!.positions[0] = "UNKNOWN";
  assert.throws(() => headsUpSeats(input.snapshot), /映射无效/);
  input = fresh();
  input.snapshot.active.pop();
  assert.throws(() => headsUpSeats(input.snapshot), /映射无效/);
  input = fresh();
  input.snapshot.hero = 2;
  assert.throws(() => headsUpSeats(input.snapshot), /Hero仍在池/);
  input = fresh();
  input.snapshot.active[2] = true;
  input.snapshot.stacks[2] = 0;
  assert.throws(() => botPostflopConfiguration(input, { AcAd: 1 }), /多人/);
  input = fresh();
  input.snapshot.events[0].street = 3;
  assert.throws(() => headsUpTableContext(input.snapshot), /公开历史/);
  input = fresh();
  input.snapshot.bets.pop();
  assert.throws(() => headsUpTableContext(input.snapshot), /账本/);
  input = fresh();
  input.chosen.actor = 0;
  assert.throws(
    () => botPostflopConfiguration(input, { AcAd: 1 }),
    /行动者不一致/,
  );
});
