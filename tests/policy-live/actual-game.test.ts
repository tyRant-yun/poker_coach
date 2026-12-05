import { unpackPracticalSession } from "../../runtime/policy/practical-backup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { DiskStore } from "../../runtime/store.ts";
import { StrategyService } from "../../runtime/analysis/strategy-service.ts";
import { GameService } from "../../runtime/game/service.ts";
import { AutoReviewService } from "../../runtime/game/auto-review.ts";
import { RealAnalysisService } from "../../runtime/analysis/real-service.ts";
import type { ReviewReport } from "../../src/modules/play/review.ts";
import type { BotTheoryAudit } from "../../src/modules/play/bot-theory.ts";
import {
  huSolverPreviewId,
  huPracticalId,
} from "../../src/modules/play/seating.ts";
import type { GameTool, HandView } from "../../src/modules/play/domain.ts";
import {
  HeadsUpPolicyEngine,
  type PolicyEngine,
  type PolicyAction,
} from "../../engines/policy-core/index.ts";

test(
  "practical provider uses genuine exact-depth preflop frequencies and preserves the executed source in review",
  { timeout: 30000 },
  async () => {
    const f = fixture();
    try {
      let h = await f.call<HandView>("game_create", {
        players: 2,
        stackBb: 20,
        botId: huPracticalId,
        positionMode: "fixed",
        fixedPosition: 0,
      });
      assert(h.botDecisions!.length > 0);
      if (!h.complete)
        h = await f.call<HandView>("game_act", {
          handId: h.id,
          handRevision: h.revision,
          kind: "fold",
        });
      assert(h.complete);
      const backup = await f.call<any>("game_export"),
        session = unpackPracticalSession(
          backup.payload.hands[0].practicalSession,
        );
      assert(session.fixedSourceHash);
      assert.equal(session.profile.version, "hu-practical/1");
      for (const record of h.botDecisions!) {
        const step = session.steps[record.sequence];
        assert.equal(step.method, "fixed-reference");
        assert.equal(step.sourceHash, session.fixedSourceHash);
        const review = await f.game.reviewPracticalPolicy(
          h.id,
          record.sequence,
        );
        assert.equal(review!.comparison.source!.hash, step.sourceHash);
        assert.equal(review!.comparison.status, "available");
        assert(review!.comparison.frequency! > 0);
        assert.deepEqual(
          review!.comparison.actions!.map(({ action, frequency }) => ({
            action,
            frequency,
          })),
          step.distribution,
        );
        assert.equal(review!.comparison.gapBb, undefined);
      }
      await f.call("game_import", { backup });
    } finally {
      f.close();
    }
  },
);
const source = process.env.RIVERLINE_POLICY_STRATEGIES;
assert(
  source,
  "RIVERLINE_POLICY_STRATEGIES must name a genuine accepted strategies.sqlite; this gate never substitutes synthetic sources",
);
function fixture(
  entropy: { handId?: () => string; deck?: () => string[] } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "riverline-live-game-"));
  execFileSync(
    resolve(".venv-rules/Scripts/python.exe"),
    [
      "-c",
      "import sqlite3,pathlib,sys; source=sqlite3.connect(pathlib.Path(sys.argv[1]).resolve().as_uri()+'?mode=ro',uri=True); dest=sqlite3.connect(sys.argv[2]); source.backup(dest); dest.close(); source.close()",
      source!,
      join(directory, "strategies.sqlite"),
    ],
    { windowsHide: true },
  );
  let store = new DiskStore(directory, "local"),
    strategies = new StrategyService(directory),
    game = new GameService(store, strategies, entropy);
  const close = () => {
    game.close();
    strategies.close();
    store.close();
  };
  return {
    directory,
    get store() {
      return store;
    },
    get game() {
      return game;
    },
    get strategies() {
      return strategies;
    },
    async call<T>(tool: GameTool, input: Record<string, unknown> = {}) {
      const result = await game.execute(tool, {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: store.state.revision,
        ...input,
      });
      assert(result.ok, JSON.stringify(result));
      return result.data as T;
    },
    restart() {
      close();
      store = new DiskStore(directory, "local");
      strategies = new StrategyService(directory);
      game = new GameService(store, strategies, entropy);
    },
    close() {
      close();
      assert(directory.startsWith(join(tmpdir(), "riverline-live-game-")));
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
test(
  "genuine accepted tables drive actual Bot preflop actions, not the old core, and keep private evidence out of the live view",
  { timeout: 30000 },
  async () => {
    const f = fixture();
    try {
      const accepted = f.strategies
        .list()
        .filter((s) => s.status === "accepted");
      assert(accepted.length >= 4);
      assert(accepted.every((s) => s.source.kind !== "synthetic-test"));
      let verified = 0;
      for (let n = 0; n < 4; n++) {
        const h = await f.call<HandView>("game_create", {
          players: 2,
          stackBb: 20,
          botId: huSolverPreviewId,
          positionMode: "fixed",
          fixedPosition: 0,
        });

        assert(!h.solverPause, JSON.stringify(h.solverPause));
        assert(h.botDecisions!.length > 0);
        assert(
          h.botDecisions!.every(
            (d) =>
              d.requested === huSolverPreviewId &&
              d.executed === huSolverPreviewId &&
              !d.fallback,
          ),
        );
        assert(!("solverSession" in h));
        assert(!("solverDecisions" in h));
        const db = new DatabaseSync(join(f.directory, "hands.sqlite"), {
          readOnly: true,
        });
        const document = JSON.parse(
          (
            db.prepare("SELECT document FROM hands WHERE id=?").get(h.id) as {
              document: string;
            }
          ).document,
        );
        db.close();
        const e = document.solverDecisions[0],
          a = document.actions[e.sequence];
        assert.equal(a.kind, e.selectedAction.kind);
        if (a.kind === "raise") assert.equal(a.amount, e.selectedAction.amount);
        const packDb = new DatabaseSync(
          join(f.directory, "strategies.sqlite"),
          { readOnly: true },
        );
        const pack = JSON.parse(
          (
            packDb
              .prepare("SELECT document FROM packs WHERE hash=?")
              .get(e.sourceHash) as { document: string }
          ).document,
        );
        packDb.close();
        assert.equal(pack.rules.stackCentibb, 2000);
        const node = pack.nodes.find((n: any) => n.path.length === 0),
          cards = document.state.holes[a.actor],
          row =
            node.rows[cards.join("")] ??
            node.rows[[...cards].reverse().join("")];
        assert(row, "real source must contain this Bot's own combo");
        const index = node.actions.findIndex(
          (action: any) =>
            action.kind === a.kind &&
            (a.kind !== "raise" || action.amount === a.amount),
        );
        assert(index >= 0);
        assert.equal(e.frequency, row.frequencies[index]);
        assert(e.frequency > 0);
        verified++;
        if (!h.complete)
          await f.call("game_act", {
            handId: h.id,
            handRevision: h.revision,
            kind: "fold",
          });
      }
      assert.equal(verified, 4);
      const backup = await f.call<any>("game_export");
      assert.equal(backup.payload.hands.length, 4);
      await f.call("game_import", { backup });
    } finally {
      f.close();
    }
  },
);
test(
  "SNG unequal depth pauses without a made-up action, survives restart and retry, and stopping never settles the pot",
  { timeout: 30000 },
  async () => {
    const f = fixture();
    try {
      const first = await f.call<HandView>("game_create", {
        players: 2,
        mode: "sng",
        botId: huSolverPreviewId,
      });
      assert.equal(first.actor, first.hero);
      const ended = await f.call<HandView>("game_act", {
        handId: first.id,
        handRevision: first.revision,
        kind: "fold",
      });
      assert(ended.complete);
      let paused = await f.call<HandView>("game_next", { handId: first.id });
      assert(paused.solverPause);
      assert.equal(paused.events.length, 0);
      assert.equal(paused.botDecisions?.length, 0);
      assert(!paused.complete);
      const original = {
        events: paused.events,
        stacks: paused.stacks,
        pot: paused.pot,
        payoffs: paused.payoffs,
      };
      f.restart();
      const reloaded = await f.call<HandView>("game_get", {
        handId: paused.id,
      });
      assert.deepEqual(reloaded.solverPause, paused.solverPause);
      paused = await f.call<HandView>("game_solver_resume", {
        handId: paused.id,
        handRevision: paused.revision,
      });
      assert(paused.solverPause);
      assert.equal(paused.solverPause!.generation, 2);
      assert.deepEqual(
        {
          events: paused.events,
          stacks: paused.stacks,
          pot: paused.pot,
          payoffs: paused.payoffs,
        },
        original,
      );
      const stopped = await f.call<HandView>("game_solver_stop", {
        handId: paused.id,
        handRevision: paused.revision,
      });
      assert(stopped.stopped);
      assert(!stopped.complete);
      assert.deepEqual(
        {
          events: stopped.events,
          stacks: stopped.stacks,
          pot: stopped.pot,
          payoffs: stopped.payoffs,
        },
        original,
      );
      assert(!f.game.restricted());
      const backup = await f.call<any>("game_export");
      await f.call("game_import", { backup });
      const next = await f.call<HandView>("game_create", {
        players: 2,
        botId: huSolverPreviewId,
      });
      assert.notEqual(next.id, stopped.id);
    } finally {
      f.close();
    }
  },
);

test(
  "declared narrow model only: real PokerKit and native Bot traverse one fixed three-street tree across restart (not source qualification or strength)",
  { timeout: 30000 },
  async () => {
    const first = [
      "Kc",
      "Kd",
      "As",
      "Ts",
      "5c",
      "Ks",
      "Qs",
      "Js",
      "5d",
      "8d",
      "5h",
      "3c",
    ];
    const deck = [
      ...first,
      ...[..."23456789TJQKA"]
        .flatMap((r) => [..."cdhs"].map((s) => r + s))
        .filter((c) => !first.includes(c)),
    ];
    const f = fixture({
      handId: () => "20000000-0000-4000-8000-000000000001",
      deck: () => deck,
    });
    try {
      // A fixed singleton royal-flush prior is a declared mathematical game,
      // injected through the documented replacement seam, never imported/accepted.
      const source = {
        hash: "c".repeat(64),
        name: "test-only narrow mathematical prior",
        depthBb: 100,
      };
      const prior: PolicyEngine = {
        id: "test-only-narrow-prior",
        range: (c) => ({
          status: "available",
          source,
          weights:
            c.position === "BB"
              ? ({ KcKd: 1 } as Record<string, number>)
              : ({ AsTs: 1 } as Record<string, number>),
          approximate: false,
          adjustments: [],
          path: c.path,
        }),
        distribution: (c) =>
          c.board.length
            ? { status: "unavailable" }
            : {
                status: "available",
                source,
                actions: [
                  {
                    action: {
                      position: c.position,
                      kind: c.path.length ? "call" : "raise",
                      ...(c.path.length ? {} : { amount: 250 }),
                    } as PolicyAction,
                    frequency: 1,
                  },
                ],
              },
        decide: () => ({ status: "unavailable" }),
        compare: () => ({ status: "unavailable" }),
      };
      f.strategies.usePolicy(
        new HeadsUpPolicyEngine(
          () => prior,
          () => f.strategies.policy.get("native-declared-tree/1"),
        ),
      );
      let h = await f.call<HandView>("game_create", {
        players: 2,
        stackBb: 100,
        botId: huSolverPreviewId,
        positionMode: "fixed",
        fixedPosition: 0,
      });
      h = await f.call<HandView>("game_act", {
        handId: h.id,
        handRevision: h.revision,
        kind: "raise",
        amount: 1000,
      });
      assert.equal(h.street, 1);
      let restarted = false;
      for (let n = 0; n < 10 && !h.complete; n++) {
        assert(!h.solverPause, JSON.stringify(h.solverPause));
        const action =
          n === 0
            ? { kind: "raise" as const }
            : (h.legal.find((a) => a.kind === "check") ??
              h.legal.find((a) => a.kind === "call"));
        assert(action);
        h = await f.call<HandView>("game_act", {
          handId: h.id,
          handRevision: h.revision,
          kind: action.kind,
          ...(n === 0 ? { amount: 1000 } : {}),
        });
        assert(!h.solverPause, JSON.stringify(h.solverPause));
        if (!restarted && !h.complete) {
          f.restart();
          h = await f.call<HandView>("game_get", { handId: h.id });
          restarted = true;
        }
      }
      assert(h.complete);
      assert(restarted);
      const db = new DatabaseSync(join(f.directory, "hands.sqlite"), {
        readOnly: true,
      });
      const doc = JSON.parse(
        (
          db.prepare("SELECT document FROM hands WHERE id=?").get(h.id) as {
            document: string;
          }
        ).document,
      );
      db.close();
      const native = doc.solverDecisions.filter((d: any) => d.model);
      assert(native.length >= 3);
      assert.equal(
        new Set(native.map((d: any) => d.model.solutionHash)).size,
        1,
        "every street reads the same original tree, not a fresh local game",
      );
      assert(
        native.every(
          (d: any) =>
            d.model.exploitabilityBb <= d.model.targetExploitabilityBb,
        ),
      );
      const undefinedEv = native.filter(
        (d: any) => d.model.conditionalEv === "unavailable-zero-opponent-reach",
      );
      assert(
        undefinedEv.length > 0,
        "actual zero-opponent-reach path is exercised",
      );
      assert(
        undefinedEv.every((d: any) =>
          d.distribution.every((a: any) => a.evBb === undefined),
        ),
        "original strategy remains executable without inventing conditional EV",
      );
      assert.equal(
        doc.solverSession.native.root.input.board.length,
        3,
        "actual future turn/river were not in the root input",
      );
      const bot = 1 - h.hero;
      assert(
        h.payoffs[bot] > 0,
        "Royal flush beats KK on the independently fixed actual runout",
      );
      const backup = await f.call<any>("game_export");
      await f.call("game_import", { backup });
      const real = new RealAnalysisService(f.store),
        auto = new AutoReviewService(f.store, f.game, real, f.strategies);
      let separateModelCalls = 0;
      real.executeAsync = async () => {
        separateModelCalls++;
        throw Error("This gate forbids creating a replacement review model");
      };
      try {
        let report = (await auto.execute("game_review_report", {
          handId: h.id,
        })) as ReviewReport;
        const end = Date.now() + 15000;
        while (
          ["queued", "running"].includes(report.status) &&
          Date.now() < end
        ) {
          await wait(40);
          report = (await auto.execute("game_review_report", {
            handId: h.id,
          })) as ReviewReport;
        }
        assert.equal(report.status, "completed", JSON.stringify(report));
        const postflop = report.nodes.filter((n) => n.street > 0);
        assert(postflop.length >= 3);
        assert(
          postflop.every(
            (n) =>
              n.policyBinding?.solutionHash === native[0].model.solutionHash,
          ),
        );
        assert(
          postflop.some(
            (n) =>
              n.actions?.every((a) => Number.isFinite(a.evBb)) &&
              n.gapBb !== undefined,
          ),
          "Hero gets actual same-tree action EV before a zero-reach deviation",
        );
        assert(
          postflop.some(
            (n) =>
              n.heroRangeModel === "original-native-policy" &&
              n.heroReference?.status === "available",
          ),
        );
        const audit = (await auto.execute("game_review_bot_theory", {
          handId: h.id,
        })) as BotTheoryAudit;
        for (const executed of native) {
          const reviewed = audit.nodes.find(
            (n) => n.sequence === executed.sequence,
          );
          assert(
            reviewed,
            "every actually executed native Bot action is reviewed",
          );
          assert.equal(reviewed.basis, "executed-policy");
          assert.equal(
            reviewed.model?.solutionHash,
            executed.model.solutionHash,
          );
          assert(Math.abs(reviewed.frequency! - executed.frequency) < 1e-6);
          if (executed.model.conditionalEv) {
            assert.equal(reviewed.gapBb, undefined);
            assert(reviewed.actions!.every((a) => a.evBb === undefined));
          }
        }
        assert.equal(separateModelCalls, 0);
        assert.equal(Object.keys(f.store.state.real?.jobs ?? {}).length, 0);
        const cancelled = await f.game.reviewSolverPolicy(
          h.id,
          native[0].sequence,
          () => true,
        );
        assert.equal(cancelled!.comparison.status, "unavailable");
        assert.equal(cancelled!.comparison.actions, undefined);
      } finally {
        auto.close();
        real.close();
      }
      const artifact = join(
          f.directory,
          "policy-blobs",
          native[0].model.solutionHash,
        ),
        originalBytes = readFileSync(artifact);
      writeFileSync(artifact, Buffer.from("corrupted native tree"));
      const corrupt = await f.game.reviewSolverPolicy(h.id, native[0].sequence);
      assert.equal(corrupt!.comparison.status, "unavailable");
      assert.equal(
        corrupt!.comparison.actions,
        undefined,
        "corrupted original tree cannot return cached EV or start a replacement solve",
      );
      writeFileSync(artifact, originalBytes);
    } finally {
      f.close();
    }
  },
);

test(
  "genuine full-range flop records required memory and rejects unchanged retries without mutating the hand or starting another job",
  { timeout: 30000 },
  async () => {
    const prefix = ["7c", "2d", "Ah", "Kh", "3c", "5d", "Ts", "9d"];
    const deck = [
      ...prefix,
      ...[..."23456789TJQKA"]
        .flatMap((r) => [..."cdhs"].map((s) => r + s))
        .filter((c) => !prefix.includes(c)),
    ];
    const f = fixture({
      handId: () => "40000000-0000-4000-8000-000000000001",
      deck: () => deck,
    });
    try {
      let h = await f.call<HandView>("game_create", {
        players: 2,
        stackBb: 100,
        botId: huSolverPreviewId,
        positionMode: "fixed",
        fixedPosition: 1,
      });
      assert.equal(h.actor, h.hero);
      h = await f.call<HandView>("game_act", {
        handId: h.id,
        handRevision: h.revision,
        kind: "call",
      });
      assert.equal(
        h.solverPause?.reason,
        "memory-limit",
        JSON.stringify(h.solverPause),
      );
      assert(h.solverPause.memory!.estimatedBytes > 2147483648);
      assert.equal(h.solverPause.memory!.budgetBytes, 2147483648);
      assert(h.solverPause.detail.includes("相同设置下重试仍会失败"));
      const before = structuredClone(h),
        jobs = readdirSync(join(f.directory, "policy-jobs"));
      f.restart();
      const denied = await f.game.execute("game_solver_resume", {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: f.store.state.revision,
        handId: h.id,
        handRevision: h.revision,
      });
      assert(
        !denied.ok && denied.code === "UNSUPPORTED_INPUT",
        JSON.stringify(denied),
      );
      const unchanged = await f.call<HandView>("game_get", { handId: h.id });
      assert.deepEqual(unchanged, before);
      assert.deepEqual(readdirSync(join(f.directory, "policy-jobs")), jobs);
      const stopped = await f.call<HandView>("game_solver_stop", {
        handId: h.id,
        handRevision: h.revision,
      });
      assert(stopped.stopped && !stopped.complete);
      assert.deepEqual(stopped.events, before.events);
      assert.deepEqual(stopped.stacks, before.stacks);
      assert.deepEqual(stopped.payoffs, before.payoffs);
      const backup = await f.call<any>("game_export");
      await f.call("game_import", { backup });
      assert.deepEqual(
        (await f.call<HandView>("game_get", { handId: h.id })).solverPause!
          .memory,
        before.solverPause!.memory,
      );
    } finally {
      f.close();
    }
  },
);
