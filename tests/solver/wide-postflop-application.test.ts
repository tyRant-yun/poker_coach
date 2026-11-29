import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore } from "../../runtime/store.ts";
import type {
  RealCase,
  RealJob,
  RealSolution,
} from "../../src/modules/analysis/real-domain.ts";

test(
  "wide postflop application: exact raises, pending lock, paged reads and restore remain one model",
  { timeout: 120000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "wide-postflop-app-"));
    let service = new AnalysisService(new DiskStore(directory, "local"));
    const call = async <T>(
      tool: string,
      input: Record<string, unknown> = {},
    ) => {
      const r = await service.executeAsync(tool, {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        ...input,
      });
      assert(r.ok, JSON.stringify(r));
      return r.data as T;
    };
    const solved: string[] = [];
    try {
      for (const board of [
        ["As", "Kd", "Qh"],
        ["As", "Kd", "Qh", "Jc"],
      ]) {
        const c = await call<RealCase>("real_case_create", {
          name: "declared small wide7 lock fixture",
          board,
          pot: 2000,
          stack: 9000,
          betPercent: "50",
          ranges: [
            { AcAd: 10000, "9c9h": 10000 },
            { "8c8d": 10000, "7c7d": 10000 },
          ],
          turn: {
            kind: "hu-wide-postflop/7",
            treeLines: [
              [{ kind: "bet", amount: 500 }],
              [
                { kind: "bet", amount: 500 },
                { kind: "raise", amount: 1234 },
              ],
              [
                { kind: "bet", amount: 500 },
                { kind: "raise", amount: 2000 },
              ],
            ],
            turnBets: [0, 0],
            riverBets: [0, 0],
          },
        });
        const spec = await call<{ ref: { id: string } }>("real_spec_create", {
          caseId: c.ref.id,
          maxSeconds: 15,
          maxIterations: 100000,
          publicBetLock: { path: [], combos: ["AcAd", "9c9h"] },
        });
        const pre = await call<{ supported: boolean; reason?: string }>(
          "real_preflight",
          { specId: spec.ref.id },
        );
        assert(pre.supported, pre.reason);
        let job = await call<RealJob>("real_analysis_start", {
          specId: spec.ref.id,
        });
        for (
          let n = 0;
          !["completed", "failed", "cancelled"].includes(job.status) &&
          n < 2000;
          n++
        ) {
          await wait(20);
          job = await call<RealJob>("real_analysis_get", { jobId: job.ref.id });
        }
        assert.equal(job.status, "completed", JSON.stringify(job));
        const solution = Object.values(service.state.real!.solutions).find(
          (s) => s.spec.id === spec.ref.id,
        )!;
        assert.equal(solution.queryModel, "native-postflop-paged/7");
        assert.equal(solution.quality, "target-met");
        const root = await call<any>("real_turn_solution_query", {
          solutionId: solution.ref.id,
          path: [],
          player: 0,
          combos: ["AcAd"],
        });
        assert.deepEqual(
          root.items[0].allocation,
          [0, 1],
          "已发生下注是完整范围公共前缀，不再次条件化",
        );
        const q = await call<any>("real_turn_solution_query", {
          solutionId: solution.ref.id,
          path: [{ kind: "action", index: 1 }],
          player: 1,
          combos: ["8c8d"],
        });
        assert(q.node.actions.includes("Raise(1234)"));
        assert(q.items[0].actionEvBb.every(Number.isFinite));
        solved.push(solution.ref.id);
      }
      const backup = await call<any>("workspace_export");
      const archive = JSON.parse(
        service.store
          .getBytes(service.state.artifacts[backup.ref.id].hash)
          .toString(),
      );
      service.close();
      service = new AnalysisService(new DiskStore(directory, "local"));
      for (const id of solved) {
        const solution = await call<RealSolution>("real_solution_load", {
          solutionId: id,
        });
        assert.equal(solution.queryModel, "native-postflop-paged/7");
      }
      service.close();
      service = new AnalysisService(
        new DiskStore(join(directory, "restored"), "local"),
      );
      await call("workspace_import", { backup: archive });
      const q = await call<any>("real_turn_solution_query", {
        solutionId: solved[0],
        path: [{ kind: "action", index: 1 }],
        player: 1,
        combos: ["8c8d"],
      });
      assert(q.node.actions.includes("Raise(1234)"));
    } finally {
      service.close();
      assert(directory.startsWith(join(tmpdir(), "wide-postflop-app-")));
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
