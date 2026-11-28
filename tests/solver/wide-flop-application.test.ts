import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore } from "../../runtime/store.ts";
import { allCombos, legalCombo } from "../../src/modules/analysis/content.ts";

test(
  "H05 wide profile preserves all 1176 combinations, pages final index, persists and keeps v5 bounded",
  { timeout: 90000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "wide-application-"));
    let service = new AnalysisService(new DiskStore(dir, "local"));
    const call = async (name: string, extra: Record<string, unknown> = {}) => {
      const r = await service.executeAsync(name, {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        ...extra,
      });
      assert.equal(r.ok, true, JSON.stringify(r));
      return (r as { data: any }).data;
    };
    try {
      const board = ["2c", "7d", "Jh"];
      const range = Object.fromEntries(
        allCombos.filter((c) => legalCombo(c, board)).map((c) => [c, 10000]),
      );
      assert.equal(Object.keys(range).length, 1176);
      // Exact source frequencies that exposed the native JSON parse drift.
      const aces = Object.keys(range).filter(
        (c) => c[0] === "A" && c[2] === "A",
      );
      range[aces[0]] = 0.9998437809731581 * 10000;
      range[aces[1]] = 9.367831250078833e-11 * 10000;
      const config = {
        name: "H05 full uniform symmetry",
        board,
        pot: 200,
        stack: 10000,
        betPercent: "50",
        ranges: [range, range],
        turn: {
          kind: "hu-flop/6",
          flopBets: [0, 0],
          turnBets: [0, 0],
          riverBets: [0, 0],
        },
      };
      const c = await call("real_case_create", config);
      const s = await call("real_spec_create", {
        caseId: c.ref.id,
        maxSeconds: 600,
      });
      assert.equal(
        (await call("real_preflight", { specId: s.ref.id })).supported,
        true,
      );
      const job = await call("real_analysis_start", { specId: s.ref.id });
      let j = job;
      for (
        let n = 0;
        n < 600 && !["completed", "failed", "cancelled"].includes(j.status);
        n++
      ) {
        await wait(50);
        j = await call("real_analysis_get", { jobId: job.ref.id });
      }
      assert.equal(j.status, "completed", j.error);
      const solution = await call("real_solution_load", {
        solutionId: j.result.id,
      });
      assert.equal(solution.queryModel, "native-flop-paged/6");
      assert.deepEqual(solution.handCounts, [1176, 1176]);
      const query = (path: unknown[] = [], offset = 1175) =>
        call("real_turn_solution_query", {
          solutionId: solution.ref.id,
          path,
          offset,
          limit: 1,
        });
      let q = await query();
      assert.equal(q.total, 1176);
      assert.equal(q.items.length, 1);
      assert.equal(q.items[0].availability, "available");
      assert(Number.isFinite(q.items[0].equity));
      let equityMass = 0,
        mass = 0;
      for (let offset = 0; offset < 1176; offset += 100) {
        const page = await call("real_turn_solution_query", {
          solutionId: solution.ref.id,
          offset,
          limit: 100,
        });
        for (const row of page.items) {
          equityMass += row.equity * row.compatibleMass;
          mass += row.compatibleMass;
        }
      }
      assert(Math.abs(equityMass / mass - 0.5) < 1e-6);
      const path: unknown[] = [
        { kind: "action", index: 0 },
        { kind: "action", index: 0 },
      ];
      q = await query(path);
      assert.equal(q.node.kind, "chance");
      assert.equal(q.node.chanceCards.length, 49);
      assert(
        Math.abs(
          q.node.chanceCards.reduce(
            (sum: number, c: any) => sum + c.probability,
            0,
          ) - 1,
        ) < 1e-6,
      );
      const turn = [...path, { kind: "deal", card: "3s" }];
      assert.equal((await query(turn)).node.board.length, 4);
      const river = [
        ...turn,
        { kind: "action", index: 0 },
        { kind: "action", index: 0 },
        { kind: "deal", card: "4s" },
      ];
      assert.equal((await query(river)).node.board.length, 5);
      await call("real_browse_save", {
        view: {
          solution: solution.ref,
          path: [],
          turnPath: river,
          labels: [],
          player: 0,
          hand: "",
          hero: "AcAd",
          metric: "ev",
          showAll: false,
          offset: 1175,
        },
      });
      service.close();
      service = new AnalysisService(new DiskStore(dir, "local"));
      assert.equal(
        (await query(river)).solution.contentHash,
        solution.ref.contentHash,
      );
      assert.deepEqual(
        (await call("real_browse_get", { solutionId: solution.ref.id }))
          .turnPath,
        river,
      );
      const old = await call("real_case_create", {
        ...config,
        turn: { ...config.turn, kind: "hu-flop/5" },
      });
      const oldSpec = await call("real_spec_create", { caseId: old.ref.id });
      assert.equal(
        (await call("real_preflight", { specId: oldSpec.ref.id })).supported,
        false,
      );
      const excessive = await service.executeAsync("real_spec_create", {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        caseId: old.ref.id,
        maxSeconds: 600,
      });
      assert.equal(excessive.ok, false);
    } finally {
      service.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test(
  "H05 real wide worker confirms cancellation, retries the frozen spec, recovers interruption and exposes budget exhaustion",
  { timeout: 90000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "wide-lifecycle-"));
    let service = new AnalysisService(new DiskStore(dir, "local"));
    const call = async (name: string, extra: Record<string, unknown> = {}) => {
      const r = await service.executeAsync(name, {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        ...extra,
      });
      assert.equal(r.ok, true, JSON.stringify(r));
      return (r as { data: any }).data;
    };
    const terminal = ["completed", "failed", "cancelled", "interrupted"];
    const progress = async (id: string) => {
      let j = await call("real_analysis_get", { jobId: id });
      for (
        let n = 0;
        n < 300 && !terminal.includes(j.status) && j.iterations < 10;
        n++
      ) {
        await wait(50);
        j = await call("real_analysis_get", { jobId: id });
      }
      assert.equal(j.status, "running", j.error);
      assert(j.iterations >= 10);
      return j;
    };
    const settled = async (id: string) => {
      let j = await call("real_analysis_get", { jobId: id });
      for (let n = 0; n < 600 && !terminal.includes(j.status); n++) {
        await wait(50);
        j = await call("real_analysis_get", { jobId: id });
      }
      return j;
    };
    try {
      const board = ["2c", "7d", "Jh"];
      const range = Object.fromEntries(
        allCombos.filter((c) => legalCombo(c, board)).map((c) => [c, 10000]),
      );
      const c = await call("real_case_create", {
        name: "H05 wide lifecycle",
        board,
        pot: 200,
        stack: 10000,
        betPercent: "50",
        ranges: [range, range],
        turn: {
          kind: "hu-flop/6",
          flopBets: [100, 100],
          turnBets: [0, 0],
          riverBets: [0, 0],
        },
      });
      const spec = await call("real_spec_create", {
        caseId: c.ref.id,
        maxSeconds: 600,
        targetNashConvPotFraction: 1e-9,
      });
      const job = await call("real_analysis_start", { specId: spec.ref.id });
      await progress(job.ref.id);
      await call("real_analysis_cancel", { jobId: job.ref.id });
      const cancelled = await settled(job.ref.id);
      assert.equal(cancelled.status, "cancelled", cancelled.error);
      assert.equal(cancelled.result, undefined);
      assert(cancelled.cancelLatencyMs < 5000);
      const retry = await call("real_analysis_retry", { jobId: job.ref.id });
      assert.deepEqual(retry.spec, spec.ref);
      await progress(retry.ref.id);
      service.close();
      service = new AnalysisService(new DiskStore(dir, "local"));
      assert.equal(
        (await call("real_analysis_get", { jobId: retry.ref.id })).status,
        "interrupted",
      );
      const queued = await call("real_analysis_retry", { jobId: retry.ref.id });
      await call("real_analysis_cancel", { jobId: queued.ref.id });
      assert.equal((await settled(queued.ref.id)).status, "cancelled");
      const bounded = await call("real_spec_create", {
        caseId: c.ref.id,
        maxIterations: 1,
        maxSeconds: 1,
        targetNashConvPotFraction: 1e-9,
      });
      const run = await call("real_analysis_start", { specId: bounded.ref.id });
      const done = await settled(run.ref.id);
      assert.equal(done.status, "completed", done.error);
      const solution = await call("real_solution_load", {
        solutionId: done.result.id,
      });
      assert.equal(solution.quality, "budget-exhausted");
      assert.deepEqual(solution.handCounts, [1176, 1176]);
    } finally {
      service.close();
      await wait(100);
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
