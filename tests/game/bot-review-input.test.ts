import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore, hash } from "../../runtime/store.ts";
import {
  botRiverConfiguration,
  botPostflopConfiguration,
  localHeroPlayer,
  uniformPublicRange,
} from "../../runtime/game/bot-review-input.ts";
import {
  actionIndex,
  type ReviewInput,
} from "../../src/modules/play/review.ts";
import type { HandView } from "../../src/modules/play/domain.ts";
import type {
  RealJob,
  RealSolution,
  RealSpec,
} from "../../src/modules/analysis/real-domain.ts";

function fixture(hero: 0 | 1 = 0, pending = 0): ReviewInput {
  const root: HandView = {
    id: crypto.randomUUID(),
    revision: 0,
    number: 1,
    players: 2,
    actor: 0,
    street: 3,
    board: ["As", "Kd", "Qh", "Jc", "2s"],
    stacks: [9000, 9000],
    bets: [0, 0],
    active: [true, true],
    pot: 2000,
    complete: false,
    payoffs: [0, 0],
    legal: [{ kind: "check" }, { kind: "raise", min: 100, max: 9000 }],
    events: [],
    version: "test",
    hero,
    heroCards: ["9c", "9h"],
    revealed: [[], []],
    marks: [],
    decisions: [],
  };
  const snapshot = structuredClone(root);
  snapshot.actor = hero;
  snapshot.pot += pending;
  snapshot.bets[1 - hero] = pending;
  snapshot.stacks[1 - hero] -= pending;
  if (pending)
    snapshot.legal = [
      { kind: "fold" },
      { kind: "call", amount: pending },
      { kind: "raise", min: 2 * pending, max: 9000 },
    ];
  if (pending === 9000)
    snapshot.legal = snapshot.legal.filter((a) => a.kind !== "raise");
  return {
    root,
    snapshot,
    prefix: [],
    sequence: 0,
    chosen: { actor: hero, kind: pending ? "call" : "check" },
  };
}
test("Bot river candidates preserve exact raise-to, prior investments and independent action paths", () => {
  const input = fixture();
  input.chosen = { actor: 0, kind: "raise", amount: 1234 };
  const config = botRiverConfiguration(input, { AcAd: 1 });
  const sizes = config.config.tree.lines
    .filter((line) => line.length === 1)
    .map((line) => ("amount" in line[0] ? line[0].amount : 0));
  assert.deepEqual(sizes, [667, 1000, 1234, 1500, 2000, 2500, 3000, 4000]);
  assert.equal(config.publicBetLock, undefined);
  assert.equal(Object.keys(config.config.ranges[0]).length, 1081);
  for (const [hero, path] of [
    [0, [0]],
    [1, []],
  ] as const) {
    const input = fixture(hero, 500);
    input.snapshot.bets[hero] = 700;
    input.snapshot.bets[1 - hero] = 1200;
    input.snapshot.pot = 3900;
    input.snapshot.legal[2] = { kind: "raise", min: 1700, max: 9700 };
    input.chosen = { actor: hero, kind: "raise", amount: 2600 };
    const c = botRiverConfiguration(input, { AcAd: 1 });
    assert.deepEqual(c.publicBetLock?.path, path);
    assert.equal(c.offset, 700);
    assert.equal(c.chosen.amount, 1900);
    assert.equal(c.config.pot, 3400);
    const targets = c.config.tree.lines
      .filter((line) => line.length === c.prefix.length + 1)
      .map((line) => line.at(-1))
      .filter((a) => a && "amount" in a)
      .map((a) => (a && "amount" in a ? a.amount : 0));
    assert(targets.includes(6000), "125%加注：500待跟注 + 4400跟注后底池×125%");
    assert(
      targets.includes(9000),
      "200%加注使用跟注后底池并裁到有效筹码，而非原底池",
    );
    assert(
      c.config.tree.lines.some((line) =>
        line.some((a) => "amount" in a && a.amount === 1900),
      ),
    );
  }
  const short = fixture();
  short.snapshot.stacks = [150, 150];
  short.snapshot.legal[1] = { kind: "raise", min: 100, max: 150 };
  const c = botRiverConfiguration(short, { AcAd: 1 });
  assert(
    c.config.tree.lines.some((line) => line.some((a) => a.kind === "all-in")),
  );
  const invalid = fixture();
  const six = fixture();
  six.snapshot.players = 6;
  six.snapshot.hero = 1;
  six.snapshot.active = [false, true, true, false, false, false];
  six.root.actor = 2;
  assert.equal(
    localHeroPlayer(six),
    0,
    "六人剩两人按现存座位顺序决定OOP，不沿用已弃牌起始行动人",
  );
  const shortCall = fixture(1, 500);
  shortCall.snapshot.stacks[1] = 200;
  shortCall.snapshot.legal = [{ kind: "fold" }, { kind: "call", amount: 200 }];
  const refunded = botRiverConfiguration(shortCall, { AcAd: 1 });
  assert.equal(refunded.config.pot, 2000);
  assert.equal(refunded.config.stack, 200);
  assert.equal(refunded.prefix[0].kind, "all-in");
  assert.equal(refunded.prefix[0].amount, 200);
  invalid.snapshot.street = 2;
  invalid.snapshot.board.pop();
  assert.throws(
    () => botRiverConfiguration(invalid, { AcAd: 1 }),
    /仅支持河牌/,
  );
});

test("Bot flop and turn retain full public ranges, exact raises and the fixed pending bet", () => {
  for (const street of [1, 2])
    for (const hero of [0, 1] as const) {
      const input = fixture(hero, 500);
      input.snapshot.street = street;
      input.snapshot.board = input.snapshot.board.slice(0, street + 2);
      input.chosen = { actor: hero, kind: "raise", amount: 1234 };
      const c = botPostflopConfiguration(input, { AcAd: 1 });
      assert("turn" in c.config);
      assert.equal(c.config.turn.kind, "hu-wide-postflop/7");
      assert.deepEqual(c.config.turn.turnBets, [0, 0]);
      assert.deepEqual(c.config.turn.riverBets, [0, 0]);
      assert.equal(
        Object.keys(c.config.ranges[c.hero]).length,
        street === 1 ? 1176 : 1128,
      );
      assert(
        c.config.turn.treeLines.some((l) =>
          l.some((a) => "amount" in a && a.amount === 1234),
        ),
      );
      assert.deepEqual(c.publicBetLock?.path, hero === 0 ? [0] : []);
    }
});

test(
  "native Bot-range river: full ranges, multiple sizes, fixed public bets and restore keep one model",
  { timeout: 90000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "bot-review-native-"));
    let service = new AnalysisService(new DiskStore(directory, "local"));
    async function call<T>(tool: string, input: Record<string, unknown> = {}) {
      const reply = await service.executeAsync(tool, {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        ...input,
      });
      assert(reply.ok, JSON.stringify(reply));
      return (reply as { data: T }).data;
    }
    try {
      for (const [hero, pending] of [
        [0, 0],
        [0, 500],
        [1, 500],
        [1, 9000],
      ] as const) {
        const input = fixture(hero, pending),
          config = botRiverConfiguration(
            input,
            Object.fromEntries(
              Object.entries(uniformPublicRange(input.snapshot.board)).map(
                ([c]) => [c, 1],
              ),
            ),
          );
        const situation = await call<{ ref: { id: string } }>(
          "real_case_create",
          config.config,
        );
        const spec = await call<RealSpec>("real_spec_create", {
          caseId: situation.ref.id,
          maxIterations: 100000,
          maxSeconds: 15,
          ...(config.publicBetLock
            ? { publicBetLock: config.publicBetLock }
            : {}),
        });
        const flight = await call<{ supported: boolean; reason?: string }>(
          "real_preflight",
          { specId: spec.ref.id },
        );
        assert(flight.supported, flight.reason);
        let job = await call<RealJob>("real_analysis_start", {
          specId: spec.ref.id,
        });
        for (
          let n = 0;
          !["completed", "failed", "cancelled"].includes(job.status) &&
          n < 1200;
          n++
        ) {
          await wait(25);
          job = await call<RealJob>("real_analysis_get", { jobId: job.ref.id });
        }
        assert.equal(job.status, "completed", JSON.stringify(job));
        const solution = Object.values(service.state.real!.solutions).find(
          (s) => s.spec.id === spec.ref.id,
        ) as RealSolution;
        assert(solution);
        assert.equal(solution.quality, "target-met");
        assert.deepEqual(solution.handCounts, [1081, 1081]);
        let path: number[] = [];
        for (const action of config.prefix) {
          const q = await call<{ node: { actions: string[] } }>(
            "real_solution_query",
            {
              solutionId: solution.ref.id,
              path,
              player: hero,
              combos: [input.snapshot.heroCards.join("")],
            },
          );
          const index = actionIndex(q.node.actions, {
            actor: 0,
            kind: action.amount !== undefined ? "raise" : "check",
            ...(action.amount ? { amount: action.amount } : {}),
          });
          assert(index >= 0);
          path.push(index);
        }
        const page = await call<{
          node: { actor: number; actions: string[] };
          items: { actionEvBb: number[]; availability: string }[];
        }>("real_solution_query", {
          solutionId: solution.ref.id,
          path,
          player: hero,
          combos: [input.snapshot.heroCards.join("")],
        });
        assert.equal(page.node.actor, hero);
        assert(
          pending === 9000 ||
            page.node.actions.filter((a) => /^(Bet|Raise|All)/i.test(a))
              .length >= 4,
        );
        assert.equal(page.items[0].availability, "available");
        assert(page.items[0].actionEvBb.every(Number.isFinite));
        if (pending) assert.equal(spec.constraints.kind, "fixed-public-bet");
      }
      service.close();
      service = new AnalysisService(new DiskStore(directory, "local"));
      assert.equal(Object.keys(service.state.real!.solutions).length, 4);
      const backup = await call<{ ref: { id: string } }>("workspace_export");
      const artifact = service.state.artifacts[backup.ref.id];
      const payload = JSON.parse(
        service.store.getBytes(artifact.hash).toString(),
      );
      service.close();
      service = new AnalysisService(
        new DiskStore(join(directory, "imported"), "local"),
      );
      const invalid = structuredClone(payload);
      const locked = Object.values(invalid.payload.state.real.specs).find(
        (s: any) => s.constraints.kind === "fixed-public-bet",
      ) as any;
      locked.constraints.allocationsHash = "0".repeat(64);
      invalid.checksum = hash(invalid.payload);
      const rejected = await service.executeAsync("workspace_import", {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        backup: invalid,
      });
      assert.equal(rejected.ok, false);
      await call("workspace_import", { backup: payload });
      assert.equal(Object.keys(service.state.real!.solutions).length, 4);
    } finally {
      service.close();
      assert(directory.startsWith(join(tmpdir(), "bot-review-native-")));
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
