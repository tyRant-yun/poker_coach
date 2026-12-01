import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { botPostflopConfiguration } from "../../runtime/game/bot-review-input.ts";
import { positions } from "../../src/modules/play/seating.ts";
import type {
  HandView,
  RuleView,
  GameAction,
} from "../../src/modules/play/domain.ts";
import type { ReviewInput } from "../../src/modules/play/review.ts";

test("PokerKit0.7.8 real sixmax prefixes reach all position-pair HU pots and preserve exact ledger through physical rotations", () => {
  const requests: {
    id: string;
    input: {
      players: 6;
      deck: string[];
      stacks: number[];
      actions: GameAction[];
    };
  }[] = [];
  const expected: {
    pair: [number, number];
    hero: number;
    street: number;
    pending: number;
  }[] = [];
  const preflopOrder = [2, 3, 4, 5, 0, 1];
  const deck = [..."23456789TJQKA"].flatMap((rank) =>
    [..."cdhs"].map((suit) => rank + suit),
  );
  for (let first = 0; first < 6; first++)
    for (let second = first + 1; second < 6; second++)
      for (const hero of [first, second])
        for (const street of [1, 2, 3])
          for (const pending of [0, 200]) {
            let opened = false;
            const actions: GameAction[] = preflopOrder.map((actor) => {
              if (actor !== first && actor !== second)
                return { actor, kind: "fold" };
              if (!opened) {
                opened = true;
                return { actor, kind: "raise", amount: 250 };
              }
              return { actor, kind: "call" };
            });
            for (let prior = 1; prior < street; prior++)
              actions.push(
                { actor: first, kind: "check" },
                { actor: second, kind: "check" },
              );
            if (hero === second) {
              actions.push({
                actor: first,
                kind: pending ? "raise" : "check",
                ...(pending ? { amount: pending } : {}),
              });
            } else if (pending)
              actions.push(
                { actor: first, kind: "check" },
                { actor: second, kind: "raise", amount: pending },
              );
            requests.push({
              id: String(requests.length),
              input: {
                players: 6,
                deck,
                stacks: [10000, 10000, 10000, 10000, 10000, 10000],
                actions,
              },
            });
            expected.push({ pair: [first, second], hero, street, pending });
          }
  assert.equal(requests.length, 180);
  const run = spawnSync(
    resolve(".venv-rules/Scripts/python.exe"),
    [resolve("engines/rules/helper.py")],
    {
      input:
        requests.map((request) => JSON.stringify(request)).join("\n") + "\n",
      encoding: "utf8",
      windowsHide: true,
      timeout: 30000,
    },
  );
  assert.equal(run.status, 0, run.stderr);
  const replies = run.stdout
    .trim()
    .split("\n")
    .map(
      (line) =>
        JSON.parse(line) as { ok: boolean; result: RuleView; error?: string },
    );
  assert.equal(replies.length, 180);
  let projections = 0,
    deadMoneyCases = 0;
  replies.forEach((reply, index) => {
    assert(reply.ok, reply.error);
    const s = reply.result,
      e = expected[index];
    assert.equal(s.version, "0.7.8");
    assert.equal(s.street, e.street);
    assert.equal(s.actor, e.hero);
    assert.equal(s.active.filter(Boolean).length, 2);
    assert.equal(s.pot - 2 * 250 - e.pending >= 0, true);
    if (s.pot - 2 * 250 - e.pending > 0) deadMoneyCases++;
    for (let rotation = 0; rotation < 6; rotation++) {
      const physical = (seat: number) => (seat + rotation) % 6;
      const remap = <T>(values: T[]) =>
        Array.from(
          { length: 6 },
          (_, seat) => values[(seat - rotation + 6) % 6],
        );
      const snapshot: HandView = {
        ...s,
        id: `rules-${index}-${rotation}`,
        revision: 0,
        number: 1,
        actor: physical(s.actor!),
        hero: physical(e.hero),
        stacks: remap(s.stacks),
        bets: remap(s.bets),
        active: remap(s.active),
        payoffs: remap(s.payoffs),
        events: s.events.map((event) => ({
          ...event,
          actor: physical(event.actor),
        })),
        heroCards: s.holes[e.hero],
        revealed: [[], [], [], [], [], []],
        marks: [],
        decisions: [],
        session: { positions: remap(positions(6)) } as HandView["session"],
      };
      // Keep the range-building input public except for Hero's permitted current hand.
      delete (snapshot as unknown as Record<string, unknown>).holes;
      delete (snapshot as unknown as Record<string, unknown>).shown;
      const chosen: GameAction = {
        actor: snapshot.hero,
        kind: e.pending ? "call" : "check",
      };
      const input: ReviewInput = {
        root: structuredClone(snapshot),
        snapshot,
        prefix: [],
        sequence: s.events.length,
        chosen,
      };
      const c = botPostflopConfiguration(input, { AsAh: 1 });
      assert.deepEqual(
        c.tableContext.solverSeats.map((seat) => seat.position),
        e.pair.map((seat) => positions(6)[seat]),
      );
      assert.equal(c.hero, e.hero === e.pair[0] ? 0 : 1);
      assert.equal(c.config.pot, s.pot - e.pending);
      assert.equal(c.config.stack, 9750);
      assert.equal(c.tableContext.sourcePot, s.pot);
      assert.equal(c.tableContext.pendingWager, e.pending);
      assert.equal(c.tableContext.publicHistory.length, s.events.length);
      projections++;
    }
  });
  assert.equal(projections, 1080);
  assert(deadMoneyCases > 0, "actual folded blinds remain in the source pot");
});
