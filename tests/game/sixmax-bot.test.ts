import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  cpSync,
  appendFileSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore } from "../../runtime/store.ts";
import {
  BotRegistry,
  SixmaxWorker,
  botCatalog,
} from "../../runtime/bots/registry.ts";
import {
  verifySixmaxPackage,
  sixmaxAdapterDir,
  sixmaxId,
} from "../../runtime/bots/sixmax-package.ts";
import type { HandView } from "../../src/modules/play/domain.ts";
import type { BotRequest } from "../../contracts/bot.ts";

const request = (): BotRequest => ({
  contract: "riverline-bot/2",
  requestId: crypto.randomUUID(),
  handId: crypto.randomUUID(),
  sessionId: crypto.randomUUID(),
  revision: 0,
  sequence: 0,
  playerId: "six-player",
  originPlayers: 6,
  actor: 2,
  dealerSeat: 5,
  street: 0,
  ownCards: ["As", "Ad"],
  board: [],
  stacks: [9950, 9900, 10000, 10000, 10000, 10000],
  startingStacks: Array(6).fill(10000),
  bets: [50, 100, 0, 0, 0, 0],
  active: Array(6).fill(true),
  pot: 150,
  smallBlind: 50,
  bigBlind: 100,
  handIndex: 1,
  history: [],
  legal: [
    { kind: "fold" },
    { kind: "call", amount: 100 },
    { kind: "raise", min: 200, max: 10000 },
  ],
  seed: "sixmax-integration",
  budgetMs: 300,
});

test("sixmax bundle rejects altered bytes, unexpected modules and adapter bytecode before strategy import", () => {
  assert.equal(botCatalog().find((b) => b.id === sixmaxId)?.available, true);
  const root = mkdtempSync(join(tmpdir(), "sixmax-package-"));
  try {
    for (const mode of ["bytes", "module", "adapter-cache"]) {
      const adapter = join(root, mode);
      cpSync(sixmaxAdapterDir, adapter, { recursive: true });
      if (mode === "bytes")
        appendFileSync(
          join(adapter, "package/sixmax_bot/runtime.py"),
          "# changed\n",
        );
      else if (mode === "module")
        appendFileSync(
          join(adapter, "package/sixmax_bot/extra.py"),
          "raise Exception()\n",
        );
      else mkdirSync(join(adapter, "__pycache__"));
      assert.throws(() =>
        verifySixmaxPackage(join(adapter, "package"), adapter),
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test(
  "sixmax worker enforces provider identity, timeout and malformed child isolation",
  { timeout: 15000 },
  async () => {
    for (const mode of [
      "silent",
      "late",
      "crash",
      "malformed",
      "wrong-source",
    ]) {
      const script = `console.log(JSON.stringify({ready:true,contract:'riverline-bot/2',source:'${sixmaxId}'}));require('readline').createInterface({input:process.stdin}).on('line',line=>{const r=JSON.parse(line);${mode === "crash" ? "process.exit(2)" : mode === "malformed" ? "console.log('bad-json')" : mode === "wrong-source" ? "console.log(JSON.stringify({ok:true,reply:{requestId:r.requestId,handId:r.handId,revision:r.revision,sequence:r.sequence,source:'hu-v2.2.2-experimental',action:{kind:'fold'},elapsedMs:1,fallback:null}}))" : mode === "late" ? "setTimeout(()=>console.log('{}'),2000)" : ""}});`;
      const worker = new SixmaxWorker({
        binary: process.execPath,
        args: ["-e", script],
      });
      const registry = new BotRegistry(undefined, worker);
      try {
        await registry.warm(sixmaxId);
        const start = performance.now();
        const reply = await registry.decide(sixmaxId, {
          ...request(),
          budgetMs: 60,
        });
        assert.equal(reply.executed, "legal-safe/1", mode);
        assert.equal(reply.action.kind, "fold");
        assert(performance.now() - start < 900, mode);
      } finally {
        registry.close();
      }
    }
    const registry = new BotRegistry();
    try {
      const reply = await registry.decide(sixmaxId, request());
      assert.equal(reply.executed, sixmaxId);
      assert.equal(reply.action.kind, "raise");
      const wrong = await registry.decide("hu-v2.2.2-experimental", request());
      assert.equal(wrong.executed, "legal-safe/1");
    } finally {
      registry.close();
    }
  },
);

test(
  "sixmax actual practice covers six Hero positions, next hand, restart and backup without HU fallback",
  { timeout: 60000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "sixmax-product-"));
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
    const finish = async (hand: HandView) => {
      let h = hand;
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
      assert.equal(
        h.payoffs.reduce((a, b) => a + b, 0),
        0,
      );
      assert(h.botDecisions!.length > 0);
      for (const d of h.botDecisions!) {
        assert.equal(d.requested, sixmaxId);
        assert.equal(d.executed, sixmaxId, JSON.stringify(d));
        assert(!d.fallback || d.fallback === "size_capped", JSON.stringify(d));
      }
      return h;
    };
    try {
      assert.equal(
        (await raw("game_create", { players: 2, botId: sixmaxId })).ok,
        false,
      );
      assert.equal(
        (
          await raw("game_create", {
            players: 6,
            botId: "hu-v2.2.2-experimental",
          })
        ).ok,
        false,
      );
      let last: HandView | undefined;
      for (let fixedPosition = 0; fixedPosition < 6; fixedPosition++) {
        const h = await call<HandView>("game_create", {
          players: 6,
          botId: sixmaxId,
          positionMode: "fixed",
          fixedPosition,
        });
        assert.equal(
          h.session!.positions[h.hero],
          ["SB", "BB", "UTG", "HJ", "CO", "BTN"][fixedPosition],
        );
        last = await finish(h);
      }
      const backup = await call("game_export");
      service.close();
      service = new AnalysisService(new DiskStore(directory, "local"));
      const restored = await call<HandView>("game_get", { handId: last!.id });
      assert.deepEqual(restored.botDecisions, last!.botDecisions);
      service.close();
      service = new AnalysisService(
        new DiskStore(join(directory, "imported"), "local"),
      );
      await call("game_import", { backup });
      const next = await call<HandView>("game_next", { handId: last!.id });
      assert.equal(next.session!.botId, sixmaxId);
      assert.equal(next.session!.handIndex, last!.session!.handIndex + 1);
      assert.equal(next.stackBb, 100);
      await finish(next);
    } finally {
      service.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
