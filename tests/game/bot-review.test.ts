import { referenceSkip } from "../helpers/reference-requirements.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import {
  replayBotRange,
  type BotRangeContext,
} from "../../runtime/bots/review-ranges.ts";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore } from "../../runtime/store.ts";
import { GameService } from "../../runtime/game/service.ts";
import { HuWorker } from "../../runtime/bots/registry.ts";
import type { HandView } from "../../src/modules/play/domain.ts";
import { canonicalCombo } from "../../src/modules/play/strategy.ts";
import { baselineAction } from "../../runtime/bots/baseline.ts";
import { validateRangeSnapshots } from "../../runtime/bots/range-snapshots.ts";
import type { ReviewReport } from "../../src/modules/play/review.ts";

function context(provider: string): BotRangeContext {
  return {
    provider,
    opponent: 1,
    deadCards: [],
    maxSeconds: 30,
    observations: [],
  };
}
test(
  "installed HU/sixmax policy replay uses pinned clean copies, never the true hidden hand",
  { timeout: 40000 },
  async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const hu = context("hu-v2.2.2-experimental");
    hu.observations = [
      {
        executed: hu.provider,
        action: { kind: "raise", amount: 250 },
        request: {
          contract: "riverline-bot/2",
          requestId: id,
          handId: id,
          sessionId: id,
          revision: 0,
          sequence: 0,
          playerId: "unknown-bot",
          originPlayers: 2,
          actor: 1,
          dealerSeat: 1,
          street: 0,
          stacks: [9900, 9950],
          startingStacks: [10000, 10000],
          bets: [100, 50],
          active: [true, true],
          pot: 150,
          smallBlind: 50,
          bigBlind: 100,
          handIndex: 1,
          history: [],
          board: [],
          legal: [
            { kind: "fold" },
            { kind: "call", amount: 50 },
            { kind: "raise", min: 200, max: 10000 },
          ],
          seed: "review-policy-parity",
          budgetMs: 500,
        },
      },
    ];
    const worker = new HuWorker();
    try {
      const actual = await worker.decide({
        ...hu.observations[0].request,
        ownCards: ["Ad", "As"],
      });
      assert.equal(actual.fallback, null);
      hu.observations[0].action = actual.action;
    } finally {
      worker.close();
    }
    const result = await replayBotRange(hu);
    assert.equal(result.status, "available", JSON.stringify(result));
    assert(result.weights!.AdAs === 1);
    assert(Object.keys(result.weights!).length < 1326);
    assert.equal(result.steps?.length, 1);
    assert.equal(result.snapshots?.[0].combos.length, 1326);
    assert(result.snapshots?.find((s) => s.kind === "action"));
    const laterBoard = ["As", "Kd", "Qh"];
    const baseline = {
      ...hu,
      provider: "baseline-heuristic/1",
      deadCards: laterBoard,
      observations: hu.observations.map((o) => ({
        ...o,
        executed: "baseline-heuristic/1",
      })),
    };
    baseline.observations[0].action = baselineAction({
      ...baseline.observations[0].request,
      ownCards: ["Ac", "Ad"],
    });
    const chronological = await replayBotRange(baseline);
    assert.equal(chronological.status, "available");
    const early = chronological.snapshots!.find((s) => s.kind === "action")!;
    assert(
      early.combos.some((c) => c.includes("As")),
      "早期动作后仍允许后来才成为公共牌的As",
    );
    assert(!Object.keys(chronological.weights!).some((c) => c.includes("As")));
    validateRangeSnapshots(
      chronological.snapshots,
      laterBoard,
      baseline.observations,
      chronological.weights!,
    );
    const corrupt = structuredClone(chronological.snapshots!);
    corrupt.at(-1)!.combos.pop();
    assert.throws(
      () =>
        validateRangeSnapshots(
          corrupt,
          laterBoard,
          baseline.observations,
          chronological.weights!,
        ),
      /快照/,
    );
    const cancelled = await replayBotRange(hu, () => true);
    assert.equal(cancelled.status, "unavailable");
    assert.equal(cancelled.weights, undefined);
    const six = context("sixmax-reference/0.2");
    six.deadCards = ["As", "Kd", "Qh", "Jc", "2s"];
    const uniform = await replayBotRange(six);
    assert.equal(uniform.status, "available", JSON.stringify(uniform));
    assert.equal(uniform.positiveCombos, 1081);
    assert.equal(uniform.method, "uniform-prior-no-own-actions");
    hu.observations[0].executed = "legal-safe/1";
    const mismatch = await replayBotRange(hu);
    assert.equal(mismatch.status, "unavailable");
    assert.equal(mismatch.weights, undefined);
  },
);

test(
  "actual Bot hand defaults to conditional ranges, keeps standard reports separate and restores originals",
  { timeout: 600000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "bot-review-product-"));
    let service = new AnalysisService(new DiskStore(directory, "local"));
    let legacyDb: DatabaseSync | undefined;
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
    async function report(handId: string) {
      let r = await call<ReviewReport>("game_review_report", { handId });
      for (
        let n = 0;
        ["queued", "running"].includes(r.status) && n < 18000;
        n++
      ) {
        await wait(30);
        r = await call<ReviewReport>("game_review_report", { handId });
      }
      assert.equal(r.status, "completed", JSON.stringify(r));
      return r;
    }
    try {
      let hand = await call<HandView>("game_create", {
        players: 2,
        botId: "baseline-heuristic/1",
        positionMode: "fixed",
        fixedPosition: 0,
      });
      const facts = new GameService(service.store);
      await assert.rejects(
        () => facts.reviewBotContext(hand.id, { snapshot: hand } as never),
        /完成本手/,
      );
      facts.close();
      for (let n = 0; !hand.complete && n < 60; n++) {
        const action =
          hand.legal.find((a) => a.kind === "check") ??
          hand.legal.find((a) => a.kind === "call");
        assert(action);
        hand = await call<HandView>("game_act", {
          handId: hand.id,
          handRevision: hand.revision,
          kind: action.kind,
        });
      }
      assert(hand.complete && hand.board.length === 5);
      const r = await report(hand.id);
      assert.equal(r.target, "bot");
      assert.equal(r.referenceHash, null);
      assert(
        r.nodes.every((n) => n.botRange?.status === "available"),
        JSON.stringify(r),
      );
      const river = r.nodes.find((n) => n.street === 3 && n.actions);
      assert(river, JSON.stringify(r));
      assert(river.actions!.length >= 4);
      assert(
        r.nodes.every(
          (n) =>
            n.botRange?.weights &&
            Object.keys(n.botRange.weights).length ===
              n.botRange.positiveCombos,
        ),
      );
      assert.equal(river.coverage?.source, "bot-policy");
      assert.equal(river.sourceTableContext?.originPlayers, 2);
      assert.equal(
        river.sourceTableContext?.schema,
        "heads-up-table-context/1",
      );
      assert.equal(river.sourceTableContext?.objective, "chipEV-local-model");
      assert(river.gapBb !== undefined);
      assert(river.botRange!.snapshots?.length);
      for (const street of [1, 2]) {
        const post = r.nodes.find((n) => n.street === street && n.actions);
        assert(
          post,
          JSON.stringify(r.nodes.filter((n) => n.street === street)),
        );
        assert.equal(post.status, "completed");
        assert.equal(post.postflopModel, "current-street-with-checkdown");
        assert(post.actions!.length >= 2);
        assert(post.actions!.every((a) => Number.isFinite(a.evBb)));
        assert(post.botRange?.rangeHash);
      }
      const reader = new GameService(service.store);
      const inputs = await reader.reviewInputs(hand.id);
      const input = inputs.find((i) => i.sequence === river.sequence)!;
      const observed = await reader.reviewBotContext(hand.id, input);
      assert(
        observed.observations.every(
          (o) =>
            !("ownCards" in o.request) &&
            o.request.board.length <= input.snapshot.board.length,
        ),
      );
      reader.close();
      const opened = await call<{ sessionId: string; solutionId: string }>(
        "game_review_open",
        { handId: hand.id, decision: river.sequence, reportId: r.reportId },
      );
      assert.equal(opened.solutionId, river.solutionId);
      const originalHash = river.botRange!.rangeHash,
        originalSolution = river.solutionId;
      await call("game_review_retry", { handId: hand.id, target: "reference" });
      const reference = await report(hand.id);
      assert.equal(reference.target, "reference");
      assert(reference.previousReports?.some((p) => p.reportId === r.reportId));
      const archived = await call<ReviewReport>("game_review_report", {
        handId: hand.id,
        reportId: r.reportId,
      });
      assert.equal(
        archived.nodes.find((n) => n.sequence === river.sequence)!.solutionId,
        originalSolution,
      );
      assert.deepEqual(
        archived.nodes.find((n) => n.sequence === river.sequence)!
          .sourceTableContext,
        river.sourceTableContext,
      );
      // Represent a real legacy count-only report, while retaining its own fixed solution.
      const legacy = structuredClone(archived);
      for (const n of legacy.nodes) {
        delete n.botRange!.weights;
        delete n.botRange!.weightsSource;
        delete n.sourceTableContext;
      }
      legacyDb = new DatabaseSync(
        join(service.store.directory, "hands.sqlite"),
      );
      legacyDb
        .prepare("UPDATE auto_report_history SET document=? WHERE reportId=?")
        .run(JSON.stringify(legacy), r.reportId!);
      const recovered = await call<ReviewReport>("game_review_report", {
        handId: hand.id,
        reportId: r.reportId,
      });
      const recoveredRange = recovered.nodes.find(
        (n) => n.sequence === river.sequence,
      )!.botRange!;
      assert.equal(
        recovered.nodes.find((n) => n.sequence === river.sequence)!
          .sourceTableContext,
        undefined,
        "legacy reports keep unknown source-table context rather than inventing current metadata",
      );
      assert.equal(recoveredRange.weightsSource, "fixed-solution");
      assert.deepEqual(
        Object.fromEntries(
          Object.entries(recoveredRange.weights!).map(([c, w]) => [
            canonicalCombo(c),
            w,
          ]),
        ),
        Object.fromEntries(
          Object.entries(river.botRange!.weights!).map(([c, w]) => [
            canonicalCombo(c),
            w,
          ]),
        ),
      );
      const unchanged = JSON.parse(
        (
          legacyDb
            .prepare(
              "SELECT document FROM auto_report_history WHERE reportId=?",
            )
            .get(r.reportId!) as { document: string }
        ).document,
      ) as ReviewReport;
      assert.equal(
        unchanged.nodes.find((n) => n.sequence === river.sequence)!.botRange!
          .weights,
        undefined,
        "旧报告仅读取固定范围，不改写历史文档",
      );
      legacyDb.close();
      legacyDb = undefined;
      service.close();
      service = new AnalysisService(new DiskStore(directory, "local"));
      const restored = await call<ReviewReport>("game_review_report", {
        handId: hand.id,
        reportId: r.reportId,
      });
      assert.equal(
        restored.nodes.find((n) => n.sequence === river.sequence)!.botRange!
          .rangeHash,
        originalHash,
      );
      assert.deepEqual(
        restored.nodes.find((n) => n.sequence === river.sequence)!.botRange!
          .weights,
        recoveredRange.weights,
      );
      assert.deepEqual(
        restored.nodes.find((n) => n.sequence === river.sequence)!.botRange!
          .snapshots,
        river.botRange!.snapshots,
      );
    } finally {
      legacyDb?.close();
      service.close();
      assert(directory.startsWith(join(tmpdir(), "bot-review-product-")));
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test(
  "switching Bot to standard chooses its own accepted source rather than freezing the Bot null source",
  { timeout: 30000, skip: referenceSkip("RIVERLINE_REFERENCE_DIRECTORY") },
  async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const directory = mkdtempSync(join(tmpdir(), "bot-source-switch-"));
    const service = new AnalysisService(new DiskStore(directory, "local"));
    async function call<T = any>(
      tool: string,
      input: Record<string, unknown> = {},
    ) {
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
      let hand = await call<HandView>("game_create", {
        players: 2,
        positionMode: "fixed",
        fixedPosition: 0,
      });
      for (let n = 0; !hand.complete && n < 60; n++) {
        const a =
          hand.legal.find((a) => a.kind === "check") ??
          hand.legal.find((a) => a.kind === "call");
        hand = await call<HandView>("game_act", {
          handId: hand.id,
          handRevision: hand.revision,
          kind: a!.kind,
        });
      }
      assert(hand.complete);
      const pack = JSON.parse(
        readFileSync(
          join(
            process.env.RIVERLINE_REFERENCE_DIRECTORY!,
            "hu-100bb-final-2000.pack.json",
          ),
          "utf8",
        ),
      );
      const accepted = await call("game_strategy_import", { pack });
      await call("game_strategy_accept", {
        hash: accepted.hash,
        evidence:
          "Existing locally accepted public Solver source, reused only to verify report source identity and mode isolation.",
      });
      const bot = await call<ReviewReport>("game_review_report", {
        handId: hand.id,
      });
      assert.equal(bot.target, "bot");
      assert.equal(bot.referenceHash, null);
      const reference = await call<ReviewReport>("game_review_retry", {
        handId: hand.id,
        target: "reference",
      });
      assert.equal(reference.referenceHash, accepted.hash);
      const again = await call<ReviewReport>("game_review_retry", {
        handId: hand.id,
        target: "bot",
      });
      assert.equal(again.referenceHash, null);
      const old = await call<ReviewReport>("game_review_report", {
        handId: hand.id,
        reportId: reference.reportId,
      });
      assert.equal(old.target, "reference");
      assert.equal(old.referenceHash, accepted.hash);
      await call("game_review_cancel", { handId: hand.id });
    } finally {
      service.close();
      assert(directory.startsWith(join(tmpdir(), "bot-source-switch-")));
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
