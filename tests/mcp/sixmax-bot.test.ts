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
  "sixmax MCP selects the exact provider, completes actual play and preserves it on next hand",
  { timeout: 30000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "sixmax-mcp-"));
    const runtime = startRuntime({ port: 0, directory, workspaceId: "local" });
    await once(runtime.server, "listening");
    const client = new Client({ name: "sixmax-integration", version: "1" });
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [resolve("scripts/mcp.mjs")],
          env: {
            ...Object.fromEntries(
              Object.entries(process.env).filter(
                (v): v is [string, string] => v[1] !== undefined,
              ),
            ),
            RIVERLINE_RUNTIME: `http://127.0.0.1:${(runtime.server.address() as { port: number }).port}`,
          },
          stderr: "pipe",
        }),
      );
      const call = async <T>(
        name: string,
        input: Record<string, unknown> = {},
      ): Promise<T> => {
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
        return reply.data as T;
      };
      const bots =
        await call<{ id: string; available: boolean; tableSizes: number[] }[]>(
          "game_bot_list",
        );
      assert(
        bots.find(
          (b) =>
            b.id === "sixmax-reference/0.2" &&
            b.available &&
            b.tableSizes.join() === "6",
        ),
      );
      let hand = await call<HandView>("game_create", {
        players: 6,
        botId: "sixmax-reference/0.2",
        positionMode: "fixed",
        fixedPosition: 1,
      });
      const finish = async () => {
        for (let i = 0; !hand.complete && i < 100; i++) {
          const a =
            hand.legal.find((a) => a.kind === "check") ??
            hand.legal.find((a) => a.kind === "call") ??
            hand.legal[0];
          hand = await call("game_act", {
            handId: hand.id,
            handRevision: hand.revision,
            kind: a.kind,
            ...(a.kind === "raise" ? { amount: a.min } : {}),
          });
        }
        assert(hand.complete);
        assert(hand.botDecisions!.length > 0);
        assert(
          hand.botDecisions!.every(
            (d) => d.executed === "sixmax-reference/0.2",
          ),
        );
        assert.equal(
          hand.payoffs.reduce((a, b) => a + b, 0),
          0,
        );
      };
      await finish();
      const first = hand;
      hand = await call("game_next", { handId: hand.id });
      assert.equal(hand.session!.botId, "sixmax-reference/0.2");
      assert.equal(hand.session!.sessionId, first.session!.sessionId);
      await finish();
      await call("game_export");
    } finally {
      await client.close();
      await runtime.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
