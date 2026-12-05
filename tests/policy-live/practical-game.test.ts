import { unpackPracticalSession } from "../../runtime/policy/practical-backup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DiskStore, hash } from "../../runtime/store.ts";
import { StrategyService } from "../../runtime/analysis/strategy-service.ts";
import { GameService } from "../../runtime/game/service.ts";
import { RealAnalysisService } from "../../runtime/analysis/real-service.ts";
import { AutoReviewService } from "../../runtime/game/auto-review.ts";
import { huPracticalId } from "../../src/modules/play/seating.ts";
import type { GameTool, HandView } from "../../src/modules/play/domain.ts";
import type { ReviewReport } from "../../src/modules/play/review.ts";
import { setTimeout as wait } from "node:timers/promises";

function fixture(
  entropy: { handId?: () => string; deck?: () => string[] } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "riverline-practical-"));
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
    get game() {
      return game;
    },
    get store() {
      return store;
    },
    get strategies() {
      return strategies;
    },
    async call<T>(tool: GameTool, input: Record<string, unknown> = {}) {
      const r = await game.execute(tool, {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: store.state.revision,
        ...input,
      });
      assert(r.ok, JSON.stringify(r));
      return r.data as T;
    },
    restart() {
      close();
      store = new DiskStore(directory, "local");
      strategies = new StrategyService(directory);
      game = new GameService(store, strategies, entropy);
    },
    document(id: string) {
      const db = new DatabaseSync(join(directory, "hands.sqlite"), {
        readOnly: true,
      });
      try {
        return JSON.parse(
          (
            db.prepare("SELECT document FROM hands WHERE id=?").get(id) as {
              document: string;
            }
          ).document,
        );
      } finally {
        db.close();
      }
    },
    close() {
      close();
      assert(directory.startsWith(join(tmpdir(), "riverline-practical-")));
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test(
  "real PokerKit: approximation continues three streets with arbitrary legal sizes, restores and separates runtime frequencies from native local EV",
  { timeout: 300000 },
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
      handId: () => "40000000-0000-4000-8000-000000000003",
      deck: () => deck,
    });
    let real: RealAnalysisService | undefined,
      auto: AutoReviewService | undefined;
    try {
      const catalog = await f.call<any[]>("game_bot_list");
      assert(catalog.some((b) => b.id === huPracticalId && b.available));
      let h = await f.call<HandView>("game_create", {
        players: 2,
        stackBb: 100,
        botId: huPracticalId,
        positionMode: "fixed",
        fixedPosition: 0,
      });
      assert(!("practicalSession" in h));
      assert(!("solverDecisions" in h));
      await assert.rejects(
        f.game.reviewPracticalPolicy(h.id, 0),
        /完成当前作答/,
      );
      let offSize = false,
        restarted = false;
      for (let n = 0; n < 20 && !h.complete; n++) {
        assert(!h.solverPause);
        assert.equal(h.actor, h.hero);
        const raise = h.legal.find((a) => a.kind === "raise");
        const action =
          !offSize && raise
            ? { kind: "raise", amount: Math.min(raise.max!, raise.min! + 37) }
            : (h.legal.find((a) => a.kind === "check") ??
              h.legal.find((a) => a.kind === "call"));
        assert(action);
        if (action.kind === "raise") offSize = true;
        h = await f.call<HandView>("game_act", {
          handId: h.id,
          handRevision: h.revision,
          kind: action.kind,
          ...(action.kind === "raise" ? { amount: action.amount } : {}),
        });
        if (!restarted && !h.complete && h.street >= 1) {
          f.restart();
          h = await f.call<HandView>("game_get", { handId: h.id });
          restarted = true;
        }
      }
      assert(h.complete);
      assert.equal(h.board.length, 5);
      assert(offSize && restarted);
      assert(
        h.botDecisions!.every(
          (d) =>
            d.executed === huPracticalId &&
            d.requested === huPracticalId &&
            !d.fallback,
        ),
      );
      const doc = f.document(h.id);
      assert.equal(doc.practicalSession.steps.length, doc.actions.length);
      assert(!doc.solverSession);
      assert(!doc.solverDecisions);
      assert(
        !readdirSync(f.directory).some(
          (p) =>
            p === "policy-jobs" && readdirSync(join(f.directory, p)).length,
        ),
      );
      for (const step of doc.practicalSession.steps) {
        assert(!("holes" in step.observation));
        assert(!("ownCards" in step.observation));
        assert(step.observation.board.length <= 5);
      }
      const before = doc.practicalSession.steps[0];
      assert.equal(before.observation.board.length, 0);
      assert.equal(
        Object.keys(doc.practicalSession.initialRanges[0]).length,
        1326,
      );
      const firstBot = h.botDecisions![0].sequence;
      const botBefore = await f.call<HandView>("game_review", {
        handId: h.id,
        decision: firstBot,
      });
      assert.equal(botBefore.events.length, firstBot);
      assert.equal(botBefore.hero, h.hero);
      assert.deepEqual(botBefore.heroCards, h.heroCards);
      const study = await f.call<any>("game_research", {
        handId: h.id,
        decision: firstBot,
      });
      assert.equal(study.snapshot.hero, h.events[firstBot].actor);
      const backup = await f.call<any>("game_export");
      await f.call("game_import", { backup });
      const corrupted = structuredClone(backup);
      corrupted.payload.hands[0].practicalSession = unpackPracticalSession(
        corrupted.payload.hands[0].practicalSession,
      );
      corrupted.payload.hands[0].practicalSession.steps[0].observation.pot++;
      corrupted.checksum = hash(corrupted.payload);
      const rejected = await f.game.execute("game_import", {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: f.store.state.revision,
        backup: corrupted,
      });
      assert(!rejected.ok);
      for (const d of h.botDecisions!) {
        const r = await f.game.reviewPracticalPolicy(h.id, d.sequence);
        assert(r?.comparison.status === "available");
        assert(r.comparison.frequency! > 0);
        assert.equal(r.comparison.gapBb, undefined);
        assert(r.comparison.actions!.every((a) => a.evBb === undefined));
      }
      real = new RealAnalysisService(f.store);
      auto = new AutoReviewService(f.store, f.game, real, f.strategies);
      auto.enqueue(h.id);
      let report: ReviewReport | undefined;
      for (let n = 0; n < 2400; n++) {
        report = (await auto.execute("game_review_report", {
          handId: h.id,
        })) as ReviewReport;
        if (report.status === "completed" || report.status === "failed") break;
        await wait(100);
      }
      assert.equal(report?.status, "completed", JSON.stringify(report));
      assert.equal(report.nodes.length, h.events.length);
      assert(report.nodes.some((n) => n.actorRole === "bot"));
      assert(report.nodes.some((n) => n.actorRole === "hero"));
      for (const role of ["hero", "bot"])
        assert(
          report.nodes.some((n) => n.actorRole === role && n.actions?.length),
          `missing native EV for ${role}`,
        );
      writeFileSync(
        ".artifacts/both-actions-native-nodes.json",
        JSON.stringify(
          report.nodes.map((n) => ({
            sequence: n.sequence,
            role: n.actorRole,
            street: n.street,
            status: n.status,
            quality: n.quality,
            local: n.localAnalysis,
            actions: n.actions?.length,
            gapBb: n.gapBb,
          })),
          null,
          2,
        ),
      );
      const capped = report.nodes.find(
        (n) =>
          n.localAnalysis?.status === "unavailable" &&
          n.localAnalysis.reason?.includes("8个节点"),
      );
      if (capped) {
        const before = report;
        await auto.execute("game_review_retry", {
          handId: h.id,
          decision: capped.sequence,
          requestId: crypto.randomUUID(),
          expectedRevision: f.store.state.revision,
        } as any);
        for (let n = 0; n < 2400; n++) {
          report = (await auto.execute("game_review_report", {
            handId: h.id,
          })) as ReviewReport;
          if (report.status === "completed" || report.status === "failed")
            break;
          await wait(100);
        }
        assert.equal(report.status, "completed");
        assert(
          report.nodes.find((n) => n.sequence === capped.sequence)!.actions
            ?.length,
        );
        for (const old of before.nodes.filter(
          (n) => n.actions?.length && n.sequence !== capped.sequence,
        ))
          assert.equal(
            report.nodes.find((n) => n.sequence === old.sequence)!.solutionId,
            old.solutionId,
          );
      }
      const botNode = report.nodes.find(
        (n) => n.actorRole === "bot" && n.actions?.length,
      )!;
      const actual = await f.game.reviewPracticalPolicy(h.id, botNode.sequence);
      assert.deepEqual(botNode.botRange!.weights, actual!.actorRange.weights);
      assert.deepEqual(
        botNode.heroReference!.weights,
        actual!.opponentRange.weights,
      );
      const opened = (await auto.execute("game_review_open", {
        handId: h.id,
        decision: botNode.sequence,
        requestId: crypto.randomUUID(),
        expectedRevision: f.store.state.revision,
      } as any)) as any;
      assert(opened.solutionId === botNode.solutionId && opened.sessionId);
      const finalBackup = await f.call<any>("game_export");
      await f.call("game_import", { backup: finalBackup });

      assert(
        report.nodes
          .filter((n) => n.street > 0)
          .some(
            (n) => n.actions?.length && n.localAnalysis?.status === "completed",
          ),
        JSON.stringify(
          report.nodes.map((n) => ({
            seq: n.sequence,
            status: n.status,
            reason: n.localAnalysis?.reason,
          })),
        ),
      );
      assert(
        report.nodes.every(
          (n) =>
            n.practicalPolicy &&
            n.heroReference?.weights &&
            n.botRange?.weights &&
            (n.street > 0 || (n.gapBb === undefined && !n.actions)) &&
            n.referenceStrategy?.length,
        ),
      );
    } finally {
      auto?.close();
      real?.close();
      f.close();
    }
  },
);

test(
  "real PokerKit: continuous SNG retains chips, rotating positions and current blind units beyond exact table depths",
  { timeout: 120000 },
  async () => {
    const f = fixture();
    try {
      let h = await f.call<HandView>("game_create", {
        players: 2,
        stackBb: 100,
        botId: huPracticalId,
        mode: "sng",
      });
      let changedDepth = false;
      for (let index = 1; index <= 12; index++) {
        assert(!h.solverPause);
        assert.equal(h.sng!.bigBlind, index <= 10 ? 100 : 150);
        assert.equal(h.session!.handIndex, index);
        if (!h.complete)
          h = await f.call<HandView>("game_act", {
            handId: h.id,
            handRevision: h.revision,
            kind: h.legal.some((a) => a.kind === "fold") ? "fold" : "check",
          });
        assert(h.complete);
        assert.equal(
          h.stacks.reduce((a, b) => a + b, 0),
          20000,
        );
        assert(
          h.botDecisions!.every(
            (d) => d.executed === huPracticalId && !d.fallback,
          ),
        );
        if (index === 5) f.restart();
        if (index < 12) {
          const prior = h;
          h = await f.call<HandView>("game_next", { handId: h.id });
          assert.deepEqual(h.sng!.startingStacks, prior.stacks);
          assert.notEqual(h.session!.dealerSeat, prior.session!.dealerSeat);
          changedDepth ||=
            Math.min(...h.sng!.startingStacks) / h.sng!.bigBlind !== 100;
        }
      }
      assert(changedDepth);
      const backup = await f.call<any>("game_export");
      await f.call("game_import", { backup });
      f.restart();
      assert.deepEqual(await f.call<HandView>("game_get", { handId: h.id }), h);
    } finally {
      f.close();
    }
  },
);

test(
  "changing only hidden opponent cards and future runout cannot change an initial practical Bot action",
  { timeout: 30000 },
  async () => {
    const seen = [];
    for (const first of [
      ["2c", "2d", "As", "Ts", "5c", "Ks", "Qs", "Js", "5d", "8d", "5h", "3c"],
      ["4c", "4d", "As", "Ts", "6c", "8s", "9s", "Js", "6d", "7d", "6h", "3c"],
    ]) {
      const deck = [
        ...first,
        ...[..."23456789TJQKA"]
          .flatMap((r) => [..."cdhs"].map((s) => r + s))
          .filter((c) => !first.includes(c)),
      ];
      const f = fixture({
        handId: () => "50000000-0000-4000-8000-000000000005",
        deck: () => deck,
      });
      try {
        const h = await f.call<HandView>("game_create", {
          players: 2,
          botId: huPracticalId,
          positionMode: "fixed",
          fixedPosition: 0,
        });
        const doc = f.document(h.id);
        const firstStep = doc.practicalSession.steps[0];
        seen.push({
          observation: firstStep.observation,
          action: firstStep.action,
          distribution: firstStep.distribution,
        });
        assert(!("practicalSession" in h));
      } finally {
        f.close();
      }
    }
    assert.deepEqual(seen[0], seen[1]);
  },
);

test(
  "legacy Hero-only reports migrate to both actors while the archived version stays unchanged",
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
      handId: () => "40000000-0000-4000-8000-000000000003",
      deck: () => deck,
    });
    let real: RealAnalysisService | undefined,
      auto: AutoReviewService | undefined;
    try {
      let h = await f.call<HandView>("game_create", {
        players: 2,
        botId: huPracticalId,
        positionMode: "fixed",
        fixedPosition: 0,
      });
      assert(!h.complete);
      h = await f.call<HandView>("game_act", {
        handId: h.id,
        handRevision: h.revision,
        kind: "fold",
      });
      real = new RealAnalysisService(f.store);
      auto = new AutoReviewService(f.store, f.game, real, f.strategies);
      let report: ReviewReport | undefined;
      for (let i = 0; i < 100; i++) {
        report = (await auto.execute("game_review_report", {
          handId: h.id,
        })) as ReviewReport;
        if (report.status === "completed") break;
        await wait(50);
      }
      assert.equal(report!.status, "completed");
      auto.close();
      auto = undefined;
      const legacy = structuredClone(report!);
      delete legacy.actionCoverage;
      legacy.nodes = legacy.nodes.filter((n) => n.actorRole !== "bot");
      const db = new DatabaseSync(join(f.directory, "hands.sqlite"));
      db.prepare("UPDATE auto_reports SET document=? WHERE handId=?").run(
        JSON.stringify(legacy),
        h.id,
      );
      db.close();
      auto = new AutoReviewService(f.store, f.game, real, f.strategies);
      for (let i = 0; i < 100; i++) {
        report = (await auto.execute("game_review_report", {
          handId: h.id,
        })) as ReviewReport;
        if (report.status === "completed") break;
        await wait(50);
      }
      assert.equal(report!.actionCoverage, "all");
      assert.equal(report!.nodes.length, h.events.length);
      assert.notEqual(report!.reportId, legacy.reportId);
      const archived = (await auto.execute("game_review_report", {
        handId: h.id,
        reportId: legacy.reportId,
      })) as ReviewReport;
      assert.deepEqual(archived.nodes, legacy.nodes);
      assert.equal(archived.actionCoverage, undefined);
    } finally {
      auto?.close();
      real?.close();
      f.close();
    }
  },
);
