import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore } from "../../runtime/store.ts";
import { validateRealState } from "../../runtime/analysis/real-validation.ts";
import type {
  RealCase,
  RealSpec,
  RealJob,
} from "../../src/modules/analysis/real-domain.ts";
import type {
  ResearchSession,
  ResearchView,
} from "../../src/modules/analysis/research-context.ts";

test(
  "research context: a new actual hypothesis solution stays separate from its origin through restart and backup validation",
  { timeout: 20000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "riverline-research-"));
    let service = new AnalysisService(new DiskStore(directory, "local"));
    const raw = (tool: string, input: Record<string, unknown> = {}) =>
      service.executeAsync(tool, {
        workspaceId: "local",
        expectedRevision: service.state.revision,
        requestId: crypto.randomUUID(),
        ...input,
      });
    const call = async <T>(
      tool: string,
      input: Record<string, unknown> = {},
    ): Promise<T> => {
      const result = await raw(tool, input);
      assert(result.ok, JSON.stringify(result));
      return result.data as T;
    };
    const sample = JSON.parse(
      readFileSync("benchmarks/solver/river-cases.json", "utf8"),
    ).cases[0];
    const solve = async (name: string, betPercent: string) => {
      const c = await call<RealCase>("real_case_create", {
        name,
        board: sample.board,
        pot: sample.pot,
        stack: sample.stack,
        betPercent,
        ranges: sample.ranges.map((r: Record<string, number>) =>
          Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v * 10000])),
        ),
      });
      const spec = await call<RealSpec>("real_spec_create", {
        caseId: c.ref.id,
        maxIterations: 100,
        maxSeconds: 2,
      });
      let job = await call<RealJob>("real_analysis_start", {
        specId: spec.ref.id,
      });
      for (
        let i = 0;
        !["completed", "failed", "cancelled", "interrupted"].includes(
          job.status,
        ) && i < 200;
        i++
      ) {
        await wait(20);
        job = await call("real_analysis_get", { jobId: job.ref.id });
      }
      assert.equal(job.status, "completed", job.error);
      const view: ResearchView = {
        solution: job.result!,
        path: [],
        turnPath: [],
        labels: [],
        player: 0,
        hand: "",
        hero: Object.keys(sample.ranges[0])[0],
        metric: "ev",
        showAll: false,
        offset: 0,
      };
      return { c, spec, job, view };
    };
    try {
      const original = await solve("原固定输入", "100");
      const context = service.real.createResearch({
        workspaceId: "local",
        handId: "context-fixture",
        decision: 6,
        reportId: "fixed-report",
        sourceId: "context-study-fixture",
        handHash: "fixture",
        caseRef: original.c.ref,
        specRef: original.spec.ref,
        original: original.view,
        facts: {
          number: 1,
          hero: 0,
          street: 3,
          board: original.c.board,
          rootBoard: original.c.board,
          heroCards: [
            original.view.hero.slice(0, 2),
            original.view.hero.slice(2),
          ],
          pot: original.c.pot,
          heroPosition: "BB",
          heroDecisionOrdinal: 4,
        },
      });
      const hypothesis = await solve("替代尺寸", "50");
      assert.notEqual(original.job.result!.id, hypothesis.job.result!.id);
      const wrong = await raw("real_research_save", {
        sessionId: context.id,
        sessionVersion: context.version,
        mode: "hypothesis",
        view: hypothesis.view,
        hypothesis: {
          draft: { name: "错误绑定" },
          caseRef: original.c.ref,
          view: hypothesis.view,
        },
      });
      assert.equal(
        wrong.ok,
        false,
        "a new result cannot be attached to the original inputs",
      );
      const changed = await call<{ version: number }>("real_research_save", {
        sessionId: context.id,
        sessionVersion: context.version,
        mode: "hypothesis",
        view: hypothesis.view,
        hypothesis: {
          draft: { name: "替代尺寸", betPercent: "50" },
          caseRef: hypothesis.c.ref,
          view: hypothesis.view,
          jobId: hypothesis.job.ref.id,
        },
      });
      await call("real_research_save", {
        sessionId: context.id,
        sessionVersion: changed.version,
        mode: "original",
        view: original.view,
      });
      const returned = await call<ResearchSession>("real_research_get", {
        sessionId: context.id,
      });
      assert.deepEqual(returned.origin, context.origin);
      assert.deepEqual(returned.view, original.view);
      assert.deepEqual(returned.hypothesis!.view, hypothesis.view);
      const oversized = await raw("real_research_save", {
        sessionId: context.id,
        sessionVersion: returned.version,
        mode: "hypothesis",
        hypothesis: {
          draft: {
            oop: "AcAd:100\n".repeat(8000),
            ip: "KhKd:100\n".repeat(8000),
          },
        },
      });
      assert.equal(!oversized.ok && oversized.code, "RESOURCE_LIMIT");
      assert.deepEqual(
        await call("real_research_get", { sessionId: context.id }),
        returned,
        "an oversized draft cannot make the existing session unreadable",
      );
      assert.doesNotThrow(() => validateRealState(service.state));
      const damaged = structuredClone(service.state);
      damaged.real!.research![context.id].origin.caseRef = hypothesis.c.ref;
      assert.throws(() => validateRealState(damaged), /研究原点/);
      service.close();
      service = new AnalysisService(new DiskStore(directory, "local"));
      assert.deepEqual(
        await call("real_research_get", { sessionId: context.id }),
        returned,
      );
      const next = await call<{ ref: unknown }>("real_solution_load", {
        solutionId: hypothesis.job.result!.id,
      });
      assert(
        next.ref,
        "the actual new native result remains readable after restart",
      );
    } finally {
      service.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
