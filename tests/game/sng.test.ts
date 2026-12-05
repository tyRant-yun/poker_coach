import { referenceIdentity } from "../../runtime/bots/hu-reference-package.ts";
import {
  huSngReferenceId,
  huLegacySngReferenceId,
} from "../../src/modules/play/seating.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore, hash } from "../../runtime/store.ts";
import { Rules } from "../../runtime/game/rules.ts";
import { sngLevel } from "../../src/modules/play/sng.ts";
import type { HandView, FramePage } from "../../src/modules/play/domain.ts";

test(
  "SNG: real chip carry, physical identities, tenth-hand blinds, recovery and tamper rejection",
  { timeout: 60000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "riverline-sng-"));
    const imported = mkdtempSync(join(tmpdir(), "riverline-sng-import-"));
    const damaged = mkdtempSync(join(tmpdir(), "riverline-sng-bad-"));
    let service = new AnalysisService(new DiskStore(directory));
    let destination: AnalysisService | undefined;
    const raw = (tool: string, input: Record<string, unknown> = {}) =>
      service.executeAsync(tool, {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        ...input,
      });
    const call = async <T>(
      tool: string,
      input: Record<string, unknown> = {},
    ): Promise<T> => {
      const r = await raw(tool, input);
      assert(r.ok, JSON.stringify(r));
      return r.data as T;
    };
    const finish = async (hand: HandView) => {
      for (let i = 0; !hand.complete && i < 100; i++) {
        const a =
          hand.legal.find((a) => a.kind === "fold") ??
          hand.legal.find((a) => a.kind === "check" || a.kind === "call")!;
        hand = await call("game_act", {
          handId: hand.id,
          handRevision: hand.revision,
          kind: a.kind,
        });
        assert.equal(hand.stacks.reduce((a, b) => a + b, 0) + hand.pot, 20000);
      }
      assert(hand.complete);
      return hand;
    };
    try {
      assert.equal(
        (await raw("game_create", { players: 6, mode: "sng" })).ok,
        false,
      );
      assert.equal(
        (
          await raw("game_create", {
            players: 2,
            mode: "sng",
            botId: "hu-cfr-reference/0.1",
          })
        ).ok,
        false,
      );
      let hand = await call<HandView>("game_create", {
        players: 2,
        mode: "sng",
        positionMode: "fixed",
        botId: huSngReferenceId,
      });
      const session = hand.session!.sessionId,
        hero = hand.hero;
      for (let n = 1; n <= 11; n++) {
        assert.equal(hand.session!.handIndex, n);
        assert.equal(hand.session!.sessionId, session);
        assert.equal(hand.hero, hero);
        assert.equal(hand.session!.mode, "rotate");
        assert.deepEqual(
          {
            level: hand.sng!.level,
            smallBlind: hand.sng!.smallBlind,
            bigBlind: hand.sng!.bigBlind,
          },
          sngLevel(n),
        );
        const frames = await call<FramePage>("game_transition_query", {
          handId: hand.id,
          handRevision: hand.revision,
          batchId: hand.transition!.batchId,
        });
        assert(
          frames.items.every(
            (f) => f.view.sng!.bigBlind === sngLevel(n).bigBlind,
          ),
        );
        hand = await finish(hand);
        assert.equal(hand.sng!.handsPlayed, n);
        assert(
          hand.botDecisions!.every(
            (d) =>
              d.executed === huSngReferenceId &&
              (!d.fallback ||
                [
                  "unsupported-depth",
                  "unsupported-blinds",
                  "postflop-frozen-core",
                  "off-tree",
                  "source-menu-not-legal",
                ].includes(d.fallback)),
          ),
          JSON.stringify(hand.botDecisions),
        );
        if (n === 10) {
          service.close();
          service = new AnalysisService(new DiskStore(directory));
          const loaded = await call<HandView>("game_get", { handId: hand.id });
          assert.deepEqual(loaded.sng, hand.sng);
        }
        if (n < 11) {
          const previous = hand;
          hand = await call("game_next", { handId: hand.id });
          assert.deepEqual(hand.sng!.startingStacks, previous.stacks);
          assert.deepEqual(hand.sng!.priorWins, previous.sng!.wins);
          assert.equal(
            hand.session!.dealerSeat,
            (previous.session!.dealerSeat + 1) % 2,
          );
          assert.equal(
            (await raw("game_next", { handId: previous.id })).ok,
            false,
          );
        }
      }
      const backup = await call<any>("game_export");
      destination = new AnalysisService(new DiskStore(imported));
      const accepted = await destination.executeAsync("game_import", {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: destination.state.revision,
        backup,
      });
      assert(accepted.ok, JSON.stringify(accepted));
      destination.close();
      destination = undefined;
      const damagedBackup = structuredClone(backup);
      damagedBackup.payload.hands[1].sng.priorWins[0]++;
      damagedBackup.checksum = hash(damagedBackup.payload);
      destination = new AnalysisService(new DiskStore(damaged));
      const rejected = await destination.executeAsync("game_import", {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: destination.state.revision,
        backup: damagedBackup,
      });
      assert.equal(rejected.ok, false);
      const list = await destination.executeAsync("game_list", {
        workspaceId: "local",
      });
      assert(list.ok);
      assert.deepEqual(list.data, []);
    } finally {
      service.close();
      destination?.close();
      for (const path of [directory, imported, damaged])
        rmSync(path, { recursive: true, force: true });
    }
  },
);

test(
  "SNG: terminal payout ends match, no rebuy via next hand, short blinds settle and missing tables stay unscored",
  { timeout: 30000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "riverline-sng-end-"));
    const rules = new Rules();
    const service = new AnalysisService(new DiskStore(directory));
    try {
      const head = [
        "Kc",
        "Kd",
        "As",
        "Ad",
        "2c",
        "3d",
        "7h",
        "9s",
        "Jc",
        "8c",
        "8d",
        "4s",
      ];
      const deck = [
        ...head,
        ...[..."23456789TJQKA"]
          .flatMap((r) => [..."cdhs"].map((s) => r + s))
          .filter((c) => !head.includes(c)),
      ];
      const actions = [
        { actor: 1, kind: "raise" as const, amount: 10000 },
        { actor: 0, kind: "call" as const },
      ];
      const state = await rules.replay({
        players: 2,
        deck,
        actions,
        stacks: [10000, 10000],
      });
      assert(state.complete);
      assert(state.stacks.some((n) => n === 0));
      const sessionId = crypto.randomUUID(),
        id = crypto.randomUUID();
      const hand = {
        id,
        number: 1,
        revision: 0,
        players: 2,
        hero: 1,
        deck,
        actions,
        marks: [],
        state,
        created: new Date().toISOString(),
        stackBb: 100,
        seating: {
          version: "seating/1",
          sessionId,
          handIndex: 1,
          mode: "rotate",
          fixedPosition: 0,
          dealerSeat: 1,
          heroSeat: 1,
          ruleToPhysical: [0, 1],
          playerIds: [sessionId + ":player-0", "hero"],
          botId: "baseline-heuristic/1",
        },
        sng: {
          version: "sng/1",
          ...sngLevel(1),
          startingStacks: [10000, 10000],
          priorWins: [0, 0],
        },
      };
      const payload = {
        version: "riverline-hands/1",
        hands: [hand],
        studies: [],
      };
      const call = (tool: string, input: Record<string, unknown> = {}) =>
        service.executeAsync(tool, {
          workspaceId: "local",
          requestId: crypto.randomUUID(),
          expectedRevision: service.state.revision,
          ...input,
        });
      const imported = await call("game_import", {
        backup: { payload, checksum: hash(payload), privateReplayData: true },
      });
      assert(imported.ok, JSON.stringify(imported));
      const get = await call("game_get", { handId: id });
      assert(get.ok);
      assert(["won", "lost"].includes((get.data as HandView).sng!.status));
      const next = await call("game_next", { handId: id });
      assert.equal(next.ok, false);
      let report: any;
      for (let i = 0; i < 600; i++) {
        const r = await call("game_review_report", { handId: id });
        assert(r.ok);
        report = r.data;
        if (report.status === "completed") break;
        await new Promise((r) => setTimeout(r, 30));
      }
      assert.equal(report.status, "completed");
      assert(
        report.nodes
          .filter((n: any) => n.street === 0)
          .every(
            (n: any) =>
              n.status === "unsupported" &&
              n.estimate === undefined &&
              n.gapBb === undefined,
          ),
      );
      const short = await rules.replay({
        players: 2,
        deck,
        actions: [],
        stacks: [25, 19975],
        smallBlind: 75,
        bigBlind: 150,
      });
      assert.equal(short.stacks.reduce((a, b) => a + b, 0) + short.pot, 20000);
      const restart = await call("game_create", { players: 2, mode: "sng" });
      assert(restart.ok);
      assert.deepEqual(
        (restart.data as HandView).sng!.startingStacks,
        [10000, 10000],
      );
    } finally {
      rules.close();
      service.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test(
  "legacy 0.4 SNG backup keeps its exact provider and carried match on restore/next, without silent upgrade",
  { timeout: 30000 },
  async () => {
    const original = mkdtempSync(join(tmpdir(), "riverline-old-sng-source-")),
      restored = mkdtempSync(join(tmpdir(), "riverline-old-sng-restored-"));
    const a = new AnalysisService(new DiskStore(original)),
      b = new AnalysisService(new DiskStore(restored));
    async function call<T>(
      service: AnalysisService,
      tool: string,
      input: Record<string, unknown> = {},
    ): Promise<T> {
      const r = await service.executeAsync(tool, {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        ...input,
      });
      assert(r.ok, JSON.stringify(r));
      return r.data as T;
    }
    try {
      let hand = await call<HandView>(a, "game_create", {
        players: 2,
        mode: "sng",
        botId: huSngReferenceId,
      });
      hand = await call(a, "game_act", {
        handId: hand.id,
        handRevision: hand.revision,
        kind: "fold",
      });
      assert(hand.complete);
      const backup = await call<any>(a, "game_export");
      const historical = backup.payload.hands[0];
      assert.equal(
        historical.botDecisions?.length ?? 0,
        0,
        "legacy-shaped protocol fixture must not forge an actual Bot execution record",
      );
      historical.seating.botId = huLegacySngReferenceId;
      historical.seating.reference = referenceIdentity(
        "old-limp",
        huLegacySngReferenceId,
      );
      backup.checksum = hash(backup.payload);
      await call(b, "game_import", { backup });
      const imported = await call<HandView>(b, "game_get", { handId: hand.id });
      assert.equal(imported.session!.botId, huLegacySngReferenceId);
      const next = await call<HandView>(b, "game_next", { handId: hand.id });
      assert.equal(next.session!.botId, huLegacySngReferenceId);
      assert.equal(next.session!.sessionId, imported.session!.sessionId);
      assert.equal(next.session!.handIndex, 2);
      assert.deepEqual(next.sng!.startingStacks, imported.stacks);
      assert.deepEqual(next.sng!.priorWins, imported.sng!.wins);
      assert(next.botDecisions!.length > 0);
      assert(
        next.botDecisions!.every((d) => d.executed === huLegacySngReferenceId),
      );
      assert.equal(next.stacks.reduce((n, v) => n + v, 0) + next.pot, 20000);
    } finally {
      a.close();
      b.close();
      for (const directory of [original, restored])
        rmSync(directory, { recursive: true, force: true });
    }
  },
);
