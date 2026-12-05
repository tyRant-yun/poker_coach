import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NativePolicyProvider } from "../../runtime/policy/native-provider.ts";
import { generalPostflopInputSchema } from "../../contracts/solver/general-postflop.ts";
import type { PolicyContext } from "../../engines/policy-core/index.ts";
import { botV3Hash } from "../../contracts/bot-v3-hash.ts";
import { takeEngineSearchSlot } from "../../runtime/engines/search-budget.ts";

test(
  "fresh native policy feeds the same real mixed distribution to actions, ranges and review, with no answer-store dependency",
  { timeout: 30000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "riverline-native-policy-")),
      provider = new NativePolicyProvider();
    const input = generalPostflopInputSchema.parse({
      schemaVersion: 8,
      caseId: "native-real-oracle",
      board: ["2c", "3d", "7h", "9s", "Jc"],
      pot: 200,
      stack: 1000,
      ranges: [{ AcAd: 1, QcQd: 0.5 }, { KcKd: 1 }],
      streetMenus: {
        flop: [
          { bet: "", raise: "" },
          { bet: "", raise: "" },
        ],
        turn: [
          { bet: "", raise: "" },
          { bet: "", raise: "" },
        ],
        river: [
          { bet: "100c", raise: "" },
          { bet: "", raise: "" },
        ],
      },
      limits: {
        maxIterations: 10000,
        targetExploitability: 0.001,
        maxMemoryBytes: 268435456,
        maxSeconds: 8,
      },
      locks: [],
    });
    const c: PolicyContext = {
      players: 2,
      position: "BB",
      startingStacks: [10000, 10000],
      smallBlind: 50,
      bigBlind: 100,
      board: input.board,
      path: [],
      postflopStateHash: botV3Hash({
        fixture: "independent-river-oracle",
        board: input.board,
        pot: 200,
        stack: 1000,
      }),
    };
    try {
      const prepared = await provider.prepare({
        context: c,
        input,
        directory: join(directory, "fresh"),
        deadlineAtUnixMs: Date.now() + 8000,
      });
      assert.equal(prepared.status, "ready", JSON.stringify(prepared));
      assert(prepared.inputHash && prepared.solutionHash);
      assert.equal(
        provider.engine.range(c, { allowApproximateDepth: false }).weights!
          .QcQd,
        0.5,
      );
      const legal = [
        { kind: "check" },
        { kind: "raise", min: 100, max: 1000 },
      ] as const;
      const d = provider.engine.distribution(c, ["Qc", "Qd"], legal);
      assert.equal(d.status, "available", d.reason);
      assert.equal(d.model!.scope, "given-range-discrete-tree");
      assert.equal(d.model!.solutionHash, prepared.solutionHash);
      assert(Math.abs(d.actions![1].frequency - 2 / 3) < 0.002);
      assert.equal(
        provider.engine.decide(c, ["Qc", "Qd"], 0.1, legal).selectedAction!
          .kind,
        "check",
      );
      assert.equal(
        provider.engine.decide(c, ["Qc", "Qd"], 0.9, legal).selectedAction!
          .kind,
        "raise",
      );
      const audit = provider.engine.compare(c, ["Qc", "Qd"], {
        position: "BB",
        kind: "raise",
        amount: 100,
      });
      assert.equal(audit.frequency, d.actions![1].frequency);
      assert(Math.abs(audit.gapBb!) < 0.001);
      assert.equal(
        provider.engine.distribution(
          { ...c, postflopStateHash: botV3Hash("changed public action") },
          ["Qc", "Qd"],
        ).status,
        "unavailable",
      );
      const late = await provider.prepare({
        context: c,
        input,
        directory: join(directory, "expired"),
        deadlineAtUnixMs: Date.now() - 1,
      });
      assert.equal(late.status, "unavailable");
      assert(!existsSync(join(directory, "expired")));
      assert.equal(
        provider.engine.decide(c, ["Qc", "Qd"], 0.9, legal).selectedAction,
        undefined,
        "failed current preparation must not silently expose an older result",
      );
    } finally {
      provider.close();
      assert(directory.startsWith(join(tmpdir(), "riverline-native-policy-")));
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test(
  "native policy respects missing coverage and the global native-search slot without a heuristic action",
  { timeout: 30000 },
  async () => {
    const directory = mkdtempSync(
        join(tmpdir(), "riverline-native-policy-cancel-"),
      ),
      provider = new NativePolicyProvider();
    const c: PolicyContext = {
      players: 2,
      position: "BB",
      startingStacks: [10000, 10000],
      smallBlind: 50,
      bigBlind: 100,
      board: ["2c", "3d", "7h", "9s", "Jc"],
      path: [],
      postflopStateHash: botV3Hash("cancel-public-state"),
    };
    const input = generalPostflopInputSchema.parse({
      schemaVersion: 8,
      caseId: "cancel-policy",
      board: c.board,
      pot: 200,
      stack: 1000,
      ranges: [{ AcAd: 1, QcQd: 0.5 }, { KcKd: 1 }],
      streetMenus: {
        flop: [
          { bet: "", raise: "" },
          { bet: "", raise: "" },
        ],
        turn: [
          { bet: "", raise: "" },
          { bet: "", raise: "" },
        ],
        river: [
          { bet: "100c", raise: "" },
          { bet: "", raise: "" },
        ],
      },
      limits: {
        maxIterations: 10000,
        targetExploitability: 0.001,
        maxMemoryBytes: 268435456,
        maxSeconds: 8,
      },
      locks: [],
    });
    try {
      assert.equal(
        provider.engine.decide(c, ["Ac", "Ad"], 0.2).status,
        "unavailable",
      );
      const release = takeEngineSearchSlot();
      try {
        const occupied = await provider.prepare({
          context: c,
          input,
          directory: join(directory, "occupied"),
          deadlineAtUnixMs: Date.now() + 8000,
        });
        assert.equal(occupied.status, "unavailable");
        assert.match(occupied.reason!, /RESOURCE_LIMIT/);
        assert(!existsSync(join(directory, "occupied")));
      } finally {
        release();
      }
      const pending = provider.prepare({
        context: c,
        input,
        directory: join(directory, "cancel"),
        deadlineAtUnixMs: Date.now() + 8000,
      });
      const busy = await provider.prepare({
        context: c,
        input,
        directory: join(directory, "busy"),
        deadlineAtUnixMs: Date.now() + 8000,
      });
      assert.equal(busy.status, "unavailable");
      assert.match(busy.reason!, /already searching/);
      provider.cancel();
      const cancelled = await pending;
      assert.equal(cancelled.status, "unavailable");
      assert.equal(
        provider.engine.decide(c, ["Ac", "Ad"], 0.2).selectedAction,
        undefined,
      );
      const retried = await provider.prepare({
        context: c,
        input,
        directory: join(directory, "retry"),
        deadlineAtUnixMs: Date.now() + 8000,
      });
      assert.equal(retried.status, "ready", JSON.stringify(retried));
    } finally {
      provider.close();
      assert(
        directory.startsWith(join(tmpdir(), "riverline-native-policy-cancel-")),
      );
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
