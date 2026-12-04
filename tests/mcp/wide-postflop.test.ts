import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startRuntime } from "../../runtime/server.ts";
import type { Reply } from "../../src/modules/analysis/domain.ts";
import type {
  RealCase,
  RealJob,
  RealSolution,
  RealSpec,
} from "../../src/modules/analysis/real-domain.ts";

test(
  "profile7 through actual MCP: exact multi-size turn tree, fixed river, saved spec and paged query survive restart (small ranges, not a capacity gate)",
  { timeout: 60000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "riverline-wide7-mcp-"));
    let runtime: ReturnType<typeof startRuntime> | undefined,
      client: Client | undefined;
    async function launch() {
      runtime = startRuntime({ directory, workspaceId: "wide7-mcp", port: 0 });
      await once(runtime.server, "listening");
      const port = (runtime.server.address() as { port: number }).port;
      client = new Client({ name: "wide7-contract", version: "1" });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: ["--import", "tsx", "runtime/mcp.ts"],
          env: {
            ...Object.fromEntries(
              Object.entries(process.env).filter(
                (e): e is [string, string] => e[1] !== undefined,
              ),
            ),
            RIVERLINE_RUNTIME: `http://127.0.0.1:${port}`,
          },
          stderr: "pipe",
        }),
      );
    }
    async function close() {
      await client?.close();
      client = undefined;
      await runtime?.close();
      runtime = undefined;
    }
    async function call<T>(
      name: string,
      input: Record<string, unknown> = {},
    ): Promise<T> {
      for (let i = 0; i < 5; i++) {
        const r = await client!.callTool({
          name,
          arguments: {
            workspaceId: "wide7-mcp",
            requestId: crypto.randomUUID(),
            expectedRevision: runtime!.service.state.revision,
            ...input,
          },
        });
        const reply = r.structuredContent as Reply;
        if (!reply.ok && reply.code === "REVISION_CONFLICT") continue;
        assert(reply.ok, JSON.stringify(reply));
        return reply.data as T;
      }
      throw Error("MCP could not obtain a stable revision");
    }
    try {
      await launch();
      const c = await call<RealCase>("real_case_create", {
        name: "small profile7 MCP contract",
        board: ["As", "Kd", "Qh", "Jc"],
        pot: 1000,
        stack: 2000,
        betPercent: "50",
        ranges: [
          { AcAd: 10000, "9c9h": 10000 },
          { "8c8d": 10000, "7c7d": 10000 },
        ],
        turn: {
          kind: "hu-wide-postflop/7",
          treeLines: [
            [{ kind: "bet", amount: 333 }],
            [
              { kind: "bet", amount: 333 },
              { kind: "raise", amount: 777 },
            ],
            [{ kind: "check" }, { kind: "bet", amount: 500 }],
          ],
          turnBets: [0, 0],
          riverBets: [0, 200],
        },
      });
      const spec = await call<RealSpec>("real_spec_create", {
        caseId: c.ref.id,
        maxSeconds: 10,
        maxIterations: 10000,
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
        let i = 0;
        i < 600 && !["completed", "failed", "cancelled"].includes(job.status);
        i++
      ) {
        await new Promise((r) => setTimeout(r, 20));
        job = await call<RealJob>("real_analysis_get", { jobId: job.ref.id });
      }
      assert.equal(job.status, "completed", job.error);
      assert(job.result);
      const solution = await call<RealSolution>("real_solution_load", {
        solutionId: job.result.id,
      });
      assert.equal(solution.queryModel, "native-postflop-paged/7");
      assert.equal(solution.spec.contentHash, spec.ref.contentHash);
      const root = await call<{ node: { actions: string[] } }>(
        "real_turn_solution_query",
        { solutionId: solution.ref.id, path: [], player: 0 },
      );
      const bet = root.node.actions.indexOf("Bet(333)");
      assert(bet >= 0, "exact current-street size was not rounded away");
      const input = {
        solutionId: solution.ref.id,
        path: [{ kind: "action", index: bet }],
        player: 1,
        combos: ["8c8d"],
      };
      const before = await call<{
        node: { actions: string[] };
        items: { actionEvBb: number[]; allocation: number[] }[];
      }>("real_turn_solution_query", input);
      assert(before.node.actions.includes("Raise(777)"));
      assert(before.items[0].actionEvBb.every(Number.isFinite));
      assert(
        Math.abs(before.items[0].allocation.reduce((a, b) => a + b, 0) - 1) <
          1e-5,
      );
      await close();
      await launch();
      const restored = await call<RealSolution>("real_solution_load", {
        solutionId: solution.ref.id,
      });
      assert.equal(restored.queryModel, solution.queryModel);
      assert.equal(restored.spec.contentHash, spec.ref.contentHash);
      const after = await call<typeof before>(
        "real_turn_solution_query",
        input,
      );
      assert.deepEqual(after.node.actions, before.node.actions);
      assert.deepEqual(
        after.items,
        before.items,
        "restart must query the same immutable fixed solution",
      );
    } finally {
      await close();
      assert(directory.startsWith(join(tmpdir(), "riverline-wide7-mcp-")));
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
