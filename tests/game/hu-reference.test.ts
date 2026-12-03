import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  cpSync,
  appendFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore, hash } from "../../runtime/store.ts";
import {
  BotRegistry,
  HuWorker,
  botCatalog,
} from "../../runtime/bots/registry.ts";
import {
  referenceIdentity,
  verifyReferencePackage,
} from "../../runtime/bots/hu-reference-package.ts";
import { huReferenceId } from "../../src/modules/play/seating.ts";
import { replayBotRange } from "../../runtime/bots/review-ranges.ts";
import type { HandView } from "../../src/modules/play/domain.ts";

test(
  "reference worker binds real scenario identity and rejects mismatched diagnostics",
  { timeout: 20000 },
  async () => {
    assert(botCatalog().find((b) => b.id === huReferenceId)?.available);
    const range = await replayBotRange({
      provider: huReferenceId,
      opponent: 0,
      deadCards: [],
      observations: [],
      maxSeconds: 30,
    });
    assert.equal(range.status, "unavailable");
    assert.match(range.reason ?? "", /固定场景身份或完整公开前缀/);
    const golden = JSON.parse(
      readFileSync("contracts/bot-golden.json", "utf8"),
    );
    const request = {
      ...golden,
      contract: "riverline-bot/2",
      startingStacks: [10000, 10000],
    };
    for (const scenario of ["old-limp", "new-no-rake"] as const) {
      const registry = new BotRegistry(),
        ref = referenceIdentity(scenario);
      try {
        const reply = await registry.decide(huReferenceId, request, ref);
        assert.equal(reply.executed, huReferenceId, JSON.stringify(reply));
        assert(!("policy" in reply) && !("switchPoint" in reply));
        const again = await registry.decide(
          huReferenceId,
          { ...request, requestId: crypto.randomUUID() },
          ref,
        );
        assert.deepEqual(again.action, reply.action);
      } finally {
        registry.close();
      }
    }
    const ref = referenceIdentity("old-limp");
    const ready = {
      ready: true,
      contract: "riverline-bot/2",
      source: huReferenceId,
      testOnly: false,
      scenarioId: ref.scenarioId,
      treeHash: ref.treeHash,
      sourceSha256: ref.sourceSha256,
      blueprintSha256: ref.blueprintSha256,
    };
    const script = `console.log(JSON.stringify(${JSON.stringify(ready)}));require('readline').createInterface({input:process.stdin}).on('line',l=>{const r=JSON.parse(l);console.log(JSON.stringify({ok:true,reply:{requestId:r.requestId,handId:r.handId,revision:r.revision,sequence:r.sequence,source:'${huReferenceId}',action:{kind:'fold'},elapsedMs:1,fallback:null,policy:{origin:'cfr-preflop',blueprintId:'old-limp',blueprintSha256:'${"0".repeat(64)}',treeHash:'${ref.treeHash}',sourceSha256:'${ref.sourceSha256}',nodeOffset:14784,coreFallback:null},switchPoint:null}}))});`;
    const worker = new HuWorker(
      { binary: process.execPath, args: ["-e", script] },
      huReferenceId,
      ref,
    );
    try {
      await worker.start();
      await assert.rejects(worker.decide(request), /中断|关闭|身份/);
    } finally {
      worker.close();
    }
  },
);

test("reference package damage and unknown identity are rejected without replacing data", () => {
  const ref = referenceIdentity("old-limp"),
    original = verifyReferencePackage(ref);
  assert.throws(() =>
    verifyReferencePackage({ ...ref, treeHash: "0".repeat(64) }),
  );
  const temp = mkdtempSync(join(tmpdir(), "hu-reference-damage-"));
  const before = process.env.RIVERLINE_HU_REFERENCE_DIRECTORY;
  try {
    cpSync(original, join(temp, "old-limp"), { recursive: true });
    appendFileSync(join(temp, "old-limp/blueprint.json"), " ");
    process.env.RIVERLINE_HU_REFERENCE_DIRECTORY = temp;
    assert.throws(() => verifyReferencePackage(ref), /损坏/);
  } finally {
    if (before === undefined)
      delete process.env.RIVERLINE_HU_REFERENCE_DIRECTORY;
    else process.env.RIVERLINE_HU_REFERENCE_DIRECTORY = before;
    rmSync(temp, { recursive: true, force: true });
  }
  assert.equal(verifyReferencePackage(ref), original);
});

test(
  "real reference practice preserves two scenarios across seats, next, restart and backup",
  { timeout: 60000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "hu-reference-product-"));
    let service = new AnalysisService(new DiskStore(directory, "local"));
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
    const finish = async (h: HandView) => {
      for (let i = 0; !h.complete && i < 100; i++) {
        const a =
          h.legal.find((a) => a.kind === "check") ??
          h.legal.find((a) => a.kind === "call") ??
          h.legal[0];
        h = await call("game_act", {
          handId: h.id,
          handRevision: h.revision,
          kind: a.kind,
          ...(a.kind === "raise" ? { amount: a.min } : {}),
        });
      }
      assert(h.complete);
      assert(h.botDecisions?.length);
      assert(
        h.botDecisions.every((d) => d.executed === huReferenceId),
        JSON.stringify(h.botDecisions),
      );
      return h;
    };
    try {
      assert.equal(
        (
          await raw("game_create", {
            players: 2,
            stackBb: 50,
            botId: huReferenceId,
          })
        ).ok,
        false,
      );
      assert.equal(
        (await raw("game_create", { players: 6, botId: huReferenceId })).ok,
        false,
      );
      let last!: HandView;
      for (const referenceScenario of ["old-limp", "new-no-rake"] as const)
        for (const fixedPosition of [0, 1]) {
          let h = await call<HandView>("game_create", {
            players: 2,
            stackBb: 100,
            botId: huReferenceId,
            referenceScenario,
            positionMode: "fixed",
            fixedPosition,
          });
          assert.equal(h.session!.reference!.scenarioId, referenceScenario);
          assert.equal(
            h.session!.positions[h.hero],
            ["BB", "BTN/SB"][fixedPosition],
          );
          assert(!JSON.stringify(h).includes('"policy"'));
          last = await finish(h);
        }
      const backup = await call<{ payload: any; checksum: string }>(
        "game_export",
      );
      service.close();
      service = new AnalysisService(new DiskStore(directory, "local"));
      const restored = await call<HandView>("game_get", { handId: last.id });
      assert.deepEqual(restored.session!.reference, last.session!.reference);
      service.close();
      service = new AnalysisService(
        new DiskStore(join(directory, "imported"), "local"),
      );
      const damaged = structuredClone(backup);
      damaged.payload.hands[0].seating.reference.treeHash = "0".repeat(64);
      damaged.checksum = hash(damaged.payload);
      assert.equal((await raw("game_import", { backup: damaged })).ok, false);
      await call("game_import", { backup });
      const next = await call<HandView>("game_next", { handId: last.id });
      assert.deepEqual(next.session!.reference, last.session!.reference);
      assert.equal(next.session!.handIndex, last.session!.handIndex + 1);
      await finish(next);
    } finally {
      service.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
