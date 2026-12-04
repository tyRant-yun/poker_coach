import { copyWorkspaceFixture } from "../helpers/workspace-fixture.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { referenceSkip } from "../helpers/reference-requirements.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startRuntime } from "../../runtime/server.ts";

test(
  "H05 MCP reads the actual 808MB native by bounded page, preserves same-solution chance paths and immutable report source",
  { timeout: 60000, skip: referenceSkip("RIVERLINE_H05_DIRECTORY") },
  async () => {
    const directory = resolve(process.env.RIVERLINE_H05_DIRECTORY!);
    const evidence = JSON.parse(
      readFileSync(join(directory, "auto-review-acceptance.json"), "utf8"),
    );
    const native = JSON.parse(
      readFileSync(join(directory, "receipt.json"), "utf8"),
    );
    const isolated = mkdtempSync(join(tmpdir(), "riverline-h05-read-"));
    copyWorkspaceFixture(join(directory, "workspace"), isolated);
    const runtime = startRuntime({
      port: 0,
      directory: isolated,
      workspaceId: "local",
    });
    await once(runtime.server, "listening");
    const port = (runtime.server.address() as { port: number }).port;
    const client = new Client({ name: "wide-flow-acceptance", version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [resolve("scripts/mcp.mjs")],
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            (x): x is [string, string] => x[1] !== undefined,
          ),
        ),
        RIVERLINE_RUNTIME: `http://127.0.0.1:${port}`,
      },
      stderr: "pipe",
    });
    const raw = async (name: string, input: Record<string, unknown> = {}) => {
      const result = await client.callTool({
        name,
        arguments: {
          workspaceId: "local",
          requestId: crypto.randomUUID(),
          expectedRevision: runtime.service.state.revision,
          ...input,
        },
      });
      const r = result.structuredContent as any;
      assert(
        Buffer.byteLength(JSON.stringify(r)) < 128 * 1024,
        "MCP response must stay bounded",
      );
      return r;
    };
    const call = async (name: string, input: Record<string, unknown> = {}) => {
      const r = await raw(name, input);
      assert.equal(r.ok, true, JSON.stringify(r));
      return r.data;
    };
    try {
      await client.connect(transport);
      for (const decision of evidence.measurements) {
        const q = await call("real_turn_solution_query", {
          solutionId: decision.solutionId,
          path: decision.turnPath,
          offset: 1175,
          limit: 1,
        });
        assert.equal(q.solution.id, native.solution.ref.id);
        assert.equal(q.node.board.length, decision.street + 2);
        assert.equal(q.total, 1176);
        assert.equal(q.items.length, 1);
      }
      const artifact =
        runtime.service.state.artifacts[native.solution.native.id];
      const page = await call("artifact_page", {
        artifactId: artifact.ref.id,
        page: Math.ceil(artifact.bytes / 65536) - 1,
      });
      assert(page);
      const archived = await call("game_review_report", {
        handId: evidence.handId,
        reportId: evidence.reportId,
      });
      assert.equal(archived.referenceHash, evidence.sourceHash);
      const current = await call("game_review_report", {
        handId: evidence.handId,
      });
      assert.equal(current.referenceHash, evidence.replacementHash);
      const backup = await raw("workspace_export");
      assert.equal(backup.ok, false);
      assert.equal(backup.code, "RESOURCE_LIMIT");
      assert.equal(backup.retryable, false);
    } finally {
      await client.close();
      await new Promise<void>((resolve) =>
        runtime.server.close(() => resolve()),
      );
      runtime.service.close();
      assert(isolated.startsWith(join(tmpdir(), "riverline-h05-read-")));
      rmSync(isolated, { recursive: true, force: true });
    }
  },
);
