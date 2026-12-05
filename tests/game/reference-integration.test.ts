import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { referenceIdentity } from "../../runtime/bots/hu-reference-package.ts";
import { replayBotRange } from "../../runtime/bots/review-ranges.ts";
import {
  huSngReferenceId,
  huLegacySngReferenceId,
} from "../../src/modules/play/seating.ts";
import { HuWorker } from "../../runtime/bots/registry.ts";
import { queryReference } from "../../runtime/bots/reference-query.ts";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore } from "../../runtime/store.ts";
import { Rules } from "../../runtime/game/rules.ts";
import { autoConfiguration } from "../../src/modules/play/review.ts";
import { preflopRangeFlow } from "../../runtime/game/preflop-flow.ts";
import type { HandView } from "../../src/modules/play/domain.ts";

test("new release protects AA at effective all-in price in both seats; old identity remains frozen", async () => {
  const base = {
    ...JSON.parse(readFileSync("contracts/bot-golden.json", "utf8")),
    contract: "riverline-bot/2",
    sequence: 2,
    ownCards: ["As", "Ah"],
    startingStacks: [9768, 10232],
    stacks: [9518, 0],
    bets: [250, 10232],
    pot: 10482,
    history: [
      { actor: 0, street: 0, kind: "raise", amount: 250 },
      { actor: 1, street: 0, kind: "raise", amount: 10232 },
    ],
    legal: [{ kind: "fold" }, { kind: "call", amount: 9518 }],
  };
  for (const seat of [0, 1]) {
    const request =
      seat === 0
        ? base
        : {
            ...base,
            actor: 1,
            dealerSeat: 1,
            startingStacks: [10232, 9768],
            stacks: [0, 9518],
            bets: [10232, 250],
            history: base.history.map(
              (e: {
                actor: number;
                street: number;
                kind: string;
                amount: number;
              }) => ({ ...e, actor: 1 - e.actor }),
            ),
          };
    const ref = referenceIdentity("old-limp", huSngReferenceId),
      worker = new HuWorker(undefined, huSngReferenceId, ref);
    try {
      const reply = await worker.decide(request);
      assert.equal(reply.source, huSngReferenceId);
      assert.equal(reply.action.kind, "call");
      assert("priceProtection" in reply && reply.priceProtection.applied);
      const p = await queryReference(ref, { op: "probabilities", request });
      assert.deepEqual(
        p.distribution,
        [[{ kind: "call" }, 1]],
        "offline policy must match the actual worker",
      );
    } finally {
      worker.close();
    }
  }
  const old = new HuWorker(
    undefined,
    huLegacySngReferenceId,
    referenceIdentity("old-limp", huLegacySngReferenceId),
  );
  try {
    assert.equal((await old.decide(base)).source, huLegacySngReferenceId);
  } finally {
    old.close();
  }
});

test("limp/check flow preserves both actors' mixed weights without future board blockers", async () => {
  const reference = referenceIdentity("old-limp", huSngReferenceId);
  const { ownCards: _private, ...first } = {
    ...JSON.parse(readFileSync("contracts/bot-golden.json", "utf8")),
    contract: "riverline-bot/2",
    startingStacks: [10000, 10000],
  };
  const second = {
    ...first,
    sequence: 1,
    actor: 1,
    playerId: "opponent-1",
    stacks: [9900, 9900],
    bets: [100, 100],
    pot: 200,
    history: [{ actor: 0, street: 0, kind: "call" }],
    legal: [{ kind: "check" }, { kind: "raise", min: 200, max: 10000 }],
  };
  const flow = await preflopRangeFlow(
    {
      provider: huSngReferenceId,
      reference,
      opponent: 1,
      deadCards: ["As", "Ks", "Qs"],
      maxSeconds: 30,
      observations: [],
      publicObservations: [
        { request: first, action: { kind: "call" } },
        { request: second, action: { kind: "check" } },
      ],
    },
    0,
    () => false,
  );
  assert.deepEqual(
    flow.map((s) => s.actor),
    [0, 1],
  );
  assert.match(flow[0].action, /limp/);
  assert.match(flow[1].action, /check/);
  assert.equal(flow[0].modelledHero, true);
  assert.equal(flow[1].modelledHero, false);
  for (const step of flow) {
    assert(step.weights, step.reason);
    assert(Object.values(step.weights).some((w) => w > 0 && w < 1));
    assert(
      Object.keys(step.weights).some((c) => c.includes("As")),
      "future flop must not remove preflop combinations",
    );
  }
});

test(
  "new reference keeps true fractional action reaches and history snapshots",
  { timeout: 45000 },
  async () => {
    const reference = referenceIdentity("old-limp", huSngReferenceId);
    const { ownCards: _private, ...request } = {
      ...JSON.parse(readFileSync("contracts/bot-golden.json", "utf8")),
      contract: "riverline-bot/2",
      startingStacks: [10000, 10000],
    };
    const observation = {
      request,
      action: { kind: "call" },
      executed: huSngReferenceId,
    };
    const result = await replayBotRange({
      provider: huSngReferenceId,
      reference,
      opponent: request.actor,
      deadCards: [],
      maxSeconds: 30,
      observations: [observation],
      publicObservations: [{ request, action: observation.action }],
    });
    assert.equal(result.status, "available", result.reason);
    assert(Object.values(result.weights!).some((w) => w > 0 && w < 1));
    assert(
      result.snapshots!.some(
        (s) =>
          s.kind === "action" &&
          Object.values(s.weights ?? {}).some((w) => w > 0 && w < 1),
      ),
    );
    assert(
      result.snapshots!.every((s) =>
        s.combos.every((c) => (s.weights?.[c] ?? 0) > 0),
      ),
    );
  },
);

test(
  "new SNG report uses exact fixed frequencies without rollout EV grading",
  { timeout: 120000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "reference-ev-"));
    const service = new AnalysisService(new DiskStore(directory));
    const call = async <T>(
      tool: string,
      input: Record<string, unknown> = {},
    ): Promise<T> => {
      const r = await service.executeAsync(tool, {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        ...input,
      });
      assert(r.ok, JSON.stringify(r));
      return r.data as T;
    };
    try {
      let h = await call<HandView>("game_create", {
        players: 2,
        mode: "sng",
        botId: huSngReferenceId,
        referenceScenario: "old-limp",
      });
      assert.equal(h.session!.botId, huSngReferenceId);
      assert(h.legal.some((a) => a.kind === "fold"));
      h = await call("game_act", {
        handId: h.id,
        handRevision: h.revision,
        kind: "fold",
      });
      assert(h.complete);
      let report: any;
      for (let i = 0; i < 1000; i++) {
        report = await call("game_review_report", { handId: h.id });
        if (report.status === "completed" || report.status === "failed") break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(report.status, "completed", JSON.stringify(report));
      const n = report.nodes[0];
      assert.equal(n.status, "completed", n.reason);
      assert.equal(n.quality, "frequency-only");
      assert(n.referenceStrategy.length >= 2);
      assert(
        Math.abs(
          n.referenceStrategy.reduce(
            (sum: number, a: any) => sum + a.frequency,
            0,
          ) - 1,
        ) < 1e-6,
      );
      assert.equal(n.estimate, undefined);
      assert.equal(n.actions, undefined);
      assert.equal(n.gapBb, undefined);
      assert(n.botRange.status === "available");
      const heroRange: any = await call("game_review_hero_range", {
        handId: h.id,
        decision: n.sequence,
      });
      assert.equal(heroRange.status, "unavailable");
      assert.equal(heroRange.weights, undefined);
      assert.equal(n.heroRangeModel, "uniform-public");
    } finally {
      service.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test("standard flop fallback uses current-street multi-size model, exact original action and no Hero leak", async () => {
  const rules = new Rules();
  try {
    const head = [
      "Ac",
      "Ad",
      "Kh",
      "Kd",
      "7c",
      "2c",
      "3d",
      "8s",
      "9c",
      "Jh",
      "Ts",
      "4h",
    ];
    const deck = [
      ...head,
      ...[..."23456789TJQKA"]
        .flatMap((r) => [..."cdhs"].map((s) => r + s))
        .filter((c) => !head.includes(c)),
    ];
    const state = await rules.replay({
      players: 2,
      deck,
      actions: [
        { actor: 1, kind: "call" },
        { actor: 0, kind: "check" },
      ],
    });
    const { holes, shown: _shown, ...safe } = state;
    const snapshot: HandView = {
      ...safe,
      id: crypto.randomUUID(),
      number: 1,
      revision: 0,
      hero: 0,
      heroCards: holes[0],
      revealed: [],
      marks: [],
      decisions: [],
    };
    const c = autoConfiguration(
      {
        snapshot,
        root: snapshot,
        prefix: [],
        sequence: 2,
        chosen: { actor: 0, kind: "check" },
      },
      "standard",
    );
    assert("turn" in c.config);
    assert.equal(c.config.turn?.kind, "hu-wide-postflop/7");
    assert(c.config.turn!.treeLines.length >= 5);
    assert.deepEqual(c.config.turn!.riverBets, [0, 0]);
  } finally {
    rules.close();
  }
});
