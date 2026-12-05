import { solverModel } from "../../contracts/solver/model-capabilities.ts";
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

for (const version of [8, 9] as const)
  test(
    `schema${version} through actual MCP: independent mixed equilibrium and immutable paged solution survive restart`,
    { timeout: 60000 },
    async () => {
      const directory = mkdtempSync(join(tmpdir(), "riverline-general8-mcp-"));
      let runtime: ReturnType<typeof startRuntime> | undefined,
        client: Client | undefined;
      async function launch() {
        runtime = startRuntime({
          directory,
          workspaceId: "general8-mcp",
          port: 0,
        });
        await once(runtime.server, "listening");
        const port = (runtime.server.address() as { port: number }).port;
        client = new Client({ name: "general8-contract", version: "1" });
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
              workspaceId: "general8-mcp",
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
          name: "schema8 real MCP equilibrium",
          board: ["2c", "3d", "7h", "9s", "Jc"],
          pot: 200,
          stack: 1000,
          betPercent: "50",
          ranges: [{ AcAd: 10000, QcQd: 5000 }, { KcKd: 10000 }],
          turn: {
            kind: solverModel(version).targetModel,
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
          },
        });
        const spec = await call<RealSpec>("real_spec_create", {
          caseId: c.ref.id,
          maxSeconds: 30,
          maxIterations: 10000,
          targetNashConvPotFraction: 0.00001,
        });
        const preflight = await call<{ supported: boolean; reason?: string }>(
          "real_preflight",
          { specId: spec.ref.id },
        );
        assert(preflight.supported, preflight.reason);
        let job = await call<RealJob>("real_analysis_start", {
          specId: spec.ref.id,
        });
        for (
          let n = 0;
          !["completed", "failed", "cancelled"].includes(job.status) &&
          n < 1000;
          n++
        ) {
          await new Promise((r) => setTimeout(r, 20));
          job = await call<RealJob>("real_analysis_get", { jobId: job.ref.id });
        }
        assert.equal(job.status, "completed", JSON.stringify(job));
        const solution = await call<RealSolution>("real_solution_load", {
          solutionId: job.result!.id,
        });
        assert.equal(solution.queryModel, solverModel(version).queryModel);
        assert.equal(solution.quality, "target-met");
        const args = {
          solutionId: solution.ref.id,
          path: [],
          player: 0,
          inRangeOnly: true,
        };
        const before = await call<any>("real_turn_solution_query", args);
        assert.deepEqual(before.node.actions, ["Check", "Bet(100)"]);
        assert(
          Math.abs(
            before.items.reduce(
              (s: number, r: any) => s + r.evBb * r.conditionalProbability,
              0,
            ) -
              16 / 9,
          ) < 0.001,
        );
        const bluff = before.items.find(
          (r: any) => r.combo.includes("Qc") && r.combo.includes("Qd"),
        );
        assert(Math.abs(bluff.allocation[1] - 2 / 3) < 0.002);
        await close();
        await launch();
        const after = await call<any>("real_turn_solution_query", args);
        assert.deepEqual(
          after,
          before,
          "real MCP restart reads the same fixed schema8 solution",
        );
      } finally {
        await close();
        assert(directory.startsWith(join(tmpdir(), "riverline-general8-mcp-")));
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
