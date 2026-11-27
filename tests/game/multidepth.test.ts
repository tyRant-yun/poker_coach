import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore, hash } from "../../runtime/store.ts";
import { Rules } from "../../runtime/game/rules.ts";
import { trainingDepths } from "../../src/modules/play/stack-profile.ts";
import type { HandView, FramePage } from "../../src/modules/play/domain.ts";
import type { ReviewInput } from "../../src/modules/play/review.ts";
import { strategyFixture } from "../helpers/strategy-fixture.ts";
import {
  validateStrategyPack,
  evaluatePreflop,
} from "../../src/modules/play/strategy.ts";

test(
  "four HU depths: real Bot, public frames, next hand, restart and replay-verified backup preserve starting stacks",
  { timeout: 60000 },
  async () => {
    for (const stackBb of trainingDepths) {
      const directory = mkdtempSync(join(tmpdir(), `hu-${stackBb}-`));
      const imported = mkdtempSync(join(tmpdir(), `hu-${stackBb}-import-`));
      let service = new AnalysisService(new DiskStore(directory));
      let destination: AnalysisService | undefined;
      const call = async <T>(
        tool: string,
        input: Record<string, unknown> = {},
      ): Promise<T> => {
        const reply = await service.executeAsync(tool, {
          workspaceId: "local",
          requestId: crypto.randomUUID(),
          expectedRevision: service.state.revision,
          ...input,
        });
        assert(reply.ok, JSON.stringify(reply));
        return reply.data as T;
      };
      const finish = async (hand: HandView) => {
        for (let step = 0; !hand.complete && step < 80; step++) {
          assert.equal(
            hand.stacks.reduce((a, b) => a + b, 0) + hand.pot,
            stackBb * 200,
          );
          const action =
            hand.legal.find((a) => a.kind === "raise") ??
            hand.legal.find((a) => a.kind === "check" || a.kind === "call")!;
          hand = await call("game_act", {
            handId: hand.id,
            handRevision: hand.revision,
            kind: action.kind,
            ...(action.kind === "raise" ? { amount: action.max } : {}),
          });
        }
        assert(hand.complete);
        assert.equal(
          hand.stacks.reduce((a, b) => a + b, 0),
          stackBb * 200,
        );
        assert.equal(hand.stackBb, stackBb);
        assert(
          hand.botDecisions?.some(
            (d) => d.executed === "hu-v2.2.2-experimental" && !d.fallback,
          ),
        );
        return hand;
      };
      try {
        let hand = await call<HandView>("game_create", {
          players: 2,
          stackBb,
          positionMode: "fixed",
          fixedPosition: 0,
          botId: "hu-v2.2.2-experimental",
        });
        const frames = await call<FramePage>("game_transition_query", {
          handId: hand.id,
          handRevision: hand.revision,
          batchId: hand.transition!.batchId,
        });
        assert(frames.items.every((frame) => frame.view.stackBb === stackBb));
        hand = await finish(hand);
        const first = hand;
        hand = await finish(await call("game_next", { handId: hand.id }));
        assert.equal(hand.session?.sessionId, first.session?.sessionId);
        const backup = await call("game_export");
        service.close();
        service = new AnalysisService(new DiskStore(directory));
        assert.equal(
          (await call<HandView>("game_get", { handId: hand.id })).stackBb,
          stackBb,
        );
        destination = new AnalysisService(new DiskStore(imported));
        const result = await destination.executeAsync("game_import", {
          workspaceId: "local",
          expectedRevision: destination.state.revision,
          requestId: crypto.randomUUID(),
          backup,
        });
        assert(result.ok, JSON.stringify(result));
        const restored = await destination.executeAsync("game_get", {
          workspaceId: "local",
          handId: hand.id,
        });
        assert(restored.ok);
        assert.equal((restored.data as HandView).stackBb, stackBb);
        assert.deepEqual((restored.data as HandView).stacks, hand.stacks);
      } finally {
        service.close();
        destination?.close();
        rmSync(directory, { recursive: true, force: true });
        rmSync(imported, { recursive: true, force: true });
      }
    }
  },
);

test("depth validation and legacy 100BB backup retain original meaning", async () => {
  const directory = mkdtempSync(join(tmpdir(), "legacy-depth-"));
  const service = new AnalysisService(new DiskStore(directory));
  const rules = new Rules();
  try {
    for (const input of [
      { players: 2, stackBb: 25 },
      { players: 6, stackBb: 20 },
    ]) {
      const reply = await service.executeAsync("game_create", {
        workspaceId: "local",
        expectedRevision: service.state.revision,
        requestId: crypto.randomUUID(),
        ...input,
      });
      assert.equal(reply.ok, false);
    }
    const deck = [..."23456789TJQKA"].flatMap((r) =>
      [..."cdhs"].map((s) => r + s),
    );
    const actions = [{ actor: 1, kind: "fold" as const }];
    const state = await rules.replay({ players: 2, deck, actions });
    const hand = {
      id: crypto.randomUUID(),
      number: 1,
      revision: 1,
      players: 2,
      hero: 0,
      deck,
      actions,
      marks: [],
      state,
      created: new Date().toISOString(),
    };
    const payload = {
      version: "riverline-hands/1",
      hands: [hand],
      studies: [],
    };
    const reply = await service.executeAsync("game_import", {
      workspaceId: "local",
      expectedRevision: service.state.revision,
      requestId: crypto.randomUUID(),
      backup: { payload, checksum: hash(payload), privateReplayData: true },
    });
    assert(reply.ok, JSON.stringify(reply));
    const restored = await service.executeAsync("game_get", {
      workspaceId: "local",
      handId: hand.id,
    });
    assert(restored.ok);
    assert.equal((restored.data as HandView).stackBb, 100);
  } finally {
    rules.close();
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("strategy v2 evaluates only its own depth and v1 cannot be reinterpreted as short-stack", () => {
  const legacy = strategyFixture();
  const oversized = structuredClone(legacy);
  oversized.schema = "riverline-strategy/2";
  oversized.rules.stackCentibb = 2000;
  oversized.nodes[0].actions[0] = {
    position: "BTN/SB",
    kind: "raise",
    amount: 10000,
  };
  assert.throws(() => validateStrategyPack(oversized), /超过策略包起始筹码/);
  assert.throws(() =>
    validateStrategyPack({
      ...legacy,
      rules: { ...legacy.rules, stackCentibb: 2000 },
    }),
  );
  for (const stackBb of trainingDepths) {
    const pack = validateStrategyPack({
      ...legacy,
      schema: "riverline-strategy/2",
      rules: { ...legacy.rules, stackCentibb: stackBb * 100 },
    });
    const snapshot = {
      players: 2,
      stackBb,
      street: 0,
      stacks: [stackBb * 100 - 100, stackBb * 100 - 50],
      bets: [100, 50],
      hero: 1,
      heroCards: ["Ks", "Kc"],
      events: [],
    } as unknown as HandView;
    const input = {
      root: snapshot,
      snapshot,
      sequence: 0,
      prefix: [],
      chosen: { actor: 1, kind: "call" },
    } as ReviewInput;
    assert.equal(evaluatePreflop(pack, "fixed", input)?.status, "completed");
    const other = { ...snapshot, stacks: [100, 100], bets: [100, 50] };
    assert.equal(
      evaluatePreflop(pack, "fixed", { ...input, root: other }),
      undefined,
    );
  }
});
