import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startRuntime } from "../../runtime/server.ts";
import type { HandView } from "../../src/modules/play/domain.ts";
import type { Reply } from "../../src/modules/analysis/domain.ts";

test(
  "MCP carries four depth profiles into actual HU Bot play and keeps the next hand at that depth",
  { timeout: 30000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "hu-depth-mcp-"));
    const runtime = startRuntime({ port: 0, directory });
    await once(runtime.server, "listening");
    const address = `http://127.0.0.1:${(runtime.server.address() as { port: number }).port}`;
    const client = new Client({ name: "hu-depth-acceptance", version: "1" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve("scripts/mcp.mjs")],
        env: {
          ...Object.fromEntries(
            Object.entries(process.env).filter(
              (entry): entry is [string, string] => entry[1] !== undefined,
            ),
          ),
          RIVERLINE_RUNTIME: address,
        },
        stderr: "pipe",
      }),
    );
    const invoke = async (
      name: string,
      input: Record<string, unknown> = {},
    ) => {
      const response = await client.callTool({
        name,
        arguments: {
          workspaceId: "local",
          requestId: crypto.randomUUID(),
          expectedRevision: runtime.service.state.revision,
          ...input,
        },
      });
      const reply = response.structuredContent as Reply;
      assert(reply.ok, JSON.stringify(reply));
      return reply.data as HandView;
    };
    const finish = async (hand: HandView) => {
      for (let i = 0; !hand.complete && i < 80; i++) {
        const action =
          hand.legal.find((a) => a.kind === "raise") ??
          hand.legal.find((a) => a.kind === "check" || a.kind === "call")!;
        hand = await invoke("game_act", {
          handId: hand.id,
          handRevision: hand.revision,
          kind: action.kind,
          ...(action.kind === "raise" ? { amount: action.max } : {}),
        });
      }
      assert(hand.complete);
      return hand;
    };
    try {
      for (const stackBb of [100, 50, 30, 20]) {
        const first = await finish(
          await invoke("game_create", {
            players: 2,
            stackBb,
            botId: "hu-v2.2.2-experimental",
            positionMode: "fixed",
            fixedPosition: 0,
          }),
        );
        assert.equal(first.stackBb, stackBb);
        assert.equal(
          first.stacks.reduce((sum, value) => sum + value),
          stackBb * 200,
        );
        const next = await finish(
          await invoke("game_next", { handId: first.id }),
        );
        assert.equal(next.stackBb, stackBb);
        assert(
          next.botDecisions?.some(
            (d) => d.executed === "hu-v2.2.2-experimental" && !d.fallback,
          ),
        );
      }
    } finally {
      await client.close();
      await runtime.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
