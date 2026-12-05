import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startRuntime } from "../../runtime/server.ts";
import type { Reply } from "../../src/modules/analysis/domain.ts";
import type { HandView } from "../../src/modules/play/domain.ts";

for (const botId of ["baseline-heuristic/1", "hu-practical/1"])
  test(
    `SNG MCP/HTTP (${botId}): carried chips, blind levels and protected observations`,
    { timeout: 60000 },
    async () => {
      const directory = mkdtempSync(join(tmpdir(), "sng-mcp-"));
      const runtime = startRuntime({ port: 0, directory });
      await once(runtime.server, "listening");
      const address = `http://127.0.0.1:${(runtime.server.address() as { port: number }).port}`;
      const client = new Client({ name: "sng-acceptance", version: "1" });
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
              RIVERLINE_RUNTIME: address,
            },
            stderr: "pipe",
          }),
        );
        const call = async <T>(
          name: string,
          input: Record<string, unknown> = {},
        ): Promise<T> => {
          const result = await client.callTool({
            name,
            arguments: {
              workspaceId: "local",
              requestId: crypto.randomUUID(),
              expectedRevision: runtime.service.state.revision,
              ...input,
            },
          });
          const reply = result.structuredContent as Reply;
          assert(reply.ok, JSON.stringify(reply));
          return reply.data as T;
        };
        let hand = await call<HandView>("game_create", {
          players: 2,
          mode: "sng",
          botId,
        });
        for (let n = 1; n <= 10; n++) {
          for (let a = 0; !hand.complete && a < 80; a++) {
            assert(!("holes" in hand) && !("deck" in hand));
            const action =
              hand.legal.find((a) => a.kind === "fold") ??
              hand.legal.find((a) => a.kind === "check" || a.kind === "call")!;
            hand = await call("game_act", {
              handId: hand.id,
              handRevision: hand.revision,
              kind: action.kind,
            });
          }
          assert(hand.complete);
          const stacks = hand.stacks;
          hand = await call("game_next", { handId: hand.id });
          assert.deepEqual(hand.sng!.startingStacks, stacks);
        }
        assert.equal(hand.sng!.bigBlind, 150);
        const session = (await (
          await fetch(`${address}/api/analysis/session`)
        ).json()) as { token: string };
        const response = (await (
          await fetch(`${address}/api/analysis/call`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-riverline-session": session.token,
            },
            body: JSON.stringify({
              tool: "game_get",
              input: { workspaceId: "local", handId: hand.id },
            }),
          })
        ).json()) as { ok: boolean; data: HandView };
        assert(response.ok);
        assert.deepEqual(response.data.sng, hand.sng);
        assert.deepEqual(response.data.stacks, hand.stacks);
      } finally {
        await client.close();
        await runtime.close();
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
