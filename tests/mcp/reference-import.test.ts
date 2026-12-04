import { referenceSkip } from "../helpers/reference-requirements.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startRuntime } from "../../runtime/server.ts";
import { handClasses } from "../../src/modules/study/domain.ts";
import { strategyFixture } from "../helpers/strategy-fixture.ts";
import {
  validateStrategyPack,
  type StrategyPack,
  type StrategySummary,
} from "../../src/modules/play/strategy.ts";
import type { Reply } from "../../src/modules/analysis/domain.ts";
import type { HandView } from "../../src/modules/play/domain.ts";
import type { ReviewReport } from "../../src/modules/play/review.ts";

async function connection(directory: string) {
  const runtime = startRuntime({ port: 0, directory });
  await once(runtime.server, "listening");
  const address = `http://127.0.0.1:${(runtime.server.address() as { port: number }).port}`;
  const client = new Client({
    name: "reference-import-acceptance",
    version: "1",
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("scripts/mcp.mjs")],
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            (e): e is [string, string] => e[1] !== undefined,
          ),
        ),
        RIVERLINE_RUNTIME: address,
      },
      stderr: "pipe",
    }),
  );
  const call = async <T>(
    tool: string,
    input: Record<string, unknown> = {},
  ): Promise<T> => {
    const r = (
      await client.callTool({
        name: tool,
        arguments: {
          workspaceId: "local",
          requestId: crypto.randomUUID(),
          expectedRevision: runtime.service.state.revision,
          ...input,
        },
      })
    ).structuredContent as Reply;
    assert(r.ok, JSON.stringify(r));
    return r.data as T;
  };
  return {
    runtime,
    address,
    client,
    call,
    close: async () => {
      await client.close();
      await runtime.close();
    },
  };
}

test("full-combo strategy import has a bounded dedicated transport and keeps ordinary commands at 1MiB", async () => {
  const directory = mkdtempSync(join(tmpdir(), "large-reference-"));
  const c = await connection(directory);
  try {
    const pack = strategyFixture();
    const combos = handClasses.flatMap((h) => h.combos);
    pack.rootRanges = [
      Object.fromEntries(combos.map((h) => [h, 1])),
      Object.fromEntries(combos.map((h) => [h, 1])),
    ];
    const actions: StrategyPack["nodes"][number]["actions"] = [
      { position: "BTN/SB", kind: "fold" },
      { position: "BTN/SB", kind: "call" },
      ...Array.from({ length: 10 }, (_, i) => ({
        position: "BTN/SB" as const,
        kind: "raise" as const,
        amount: 200 + i * 50,
      })),
    ];
    pack.nodes = Array.from({ length: 3 }, (_, i) => ({
      path: i
        ? [
            {
              position: "BB" as const,
              kind: "raise" as const,
              amount: 200 + i * 50,
            },
          ]
        : [],
      actor: "BTN/SB",
      actions,
      rows: Object.fromEntries(
        combos.map((h) => [
          h,
          {
            frequencies: Array(12).fill(1 / 12),
            actionEvBb: Array(12).fill(0),
          },
        ]),
      ),
      continuation: "Synthetic transport-only fixture, not strategy evidence",
    }));
    const bytes = Buffer.byteLength(
      JSON.stringify({ tool: "game_strategy_import", input: { pack } }),
    );
    assert(
      bytes > 1024 * 1024 && bytes < 8 * 1024 * 1024,
      `fixture bytes ${bytes}`,
    );
    const token = (
      await (await fetch(`${c.address}/api/analysis/session`)).json()
    ).token;
    const post = (path: string, body: unknown) =>
      fetch(`${c.address}/api/analysis/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Riverline-Session": token,
        },
        body: JSON.stringify(body),
      });
    assert.equal(
      (await post("call", { tool: "game_strategy_import", input: { pack } }))
        .status,
      413,
    );
    assert.equal(
      (await post("strategy-import", { tool: "game_list" })).status,
      400,
    );
    const imported = await c.call<StrategySummary>("game_strategy_import", {
      pack,
    });
    assert.equal(imported.nodes, 3);
    assert.equal(imported.status, "candidate");
    assert.equal(
      (await c.call<StrategySummary[]>("game_strategy_list")).length,
      1,
    );
  } finally {
    await c.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

const referenceDirectory = process.env.RIVERLINE_REFERENCE_DIRECTORY;
test(
  "actual four-depth public Solver packs import via MCP, score exact original decisions and survive a runtime restart",
  { skip: referenceSkip("RIVERLINE_REFERENCE_DIRECTORY"), timeout: 60000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "actual-reference-"));
    let c = await connection(directory);
    const saved: { id: string; hash: string; sequence: number; gap: number }[] =
      [];
    try {
      for (const depth of [100, 50, 30, 20]) {
        const pack = validateStrategyPack(
          JSON.parse(
            readFileSync(
              join(referenceDirectory!, `hu-${depth}bb-final-2000.pack.json`),
              "utf8",
            ),
          ),
        );
        assert.equal(
          pack.source.model?.kind,
          "approximate-leafnet-class-model",
        );
        const imported = await c.call<StrategySummary>("game_strategy_import", {
          pack,
        });
        await c.call("game_strategy_accept", {
          hash: imported.hash,
          evidence:
            "本地实际固定公开Solver初版：阻断/无抽水账本/行动EV算例及质量门已核验；限声明模型和合格路径，非完整GTO。",
        });
        const row = await c.call<{
          availability: string;
          row: { frequencies: number[] };
        }>("game_strategy_query", {
          hash: imported.hash,
          path: [],
          combo: "AcAd",
        });
        assert.equal(row.availability, "available");
        assert.deepEqual(
          row.row.frequencies,
          pack.nodes[0].rows.AcAd.frequencies,
        );
        const rare = pack.nodes.find(
          (n) => n.validation?.status === "low-reach",
        );
        if (rare)
          assert.equal(
            (
              await c.call<{ availability: string }>("game_strategy_query", {
                hash: imported.hash,
                path: rare.path,
                combo: "AcAd",
              })
            ).availability,
            "quality-insufficient",
          );
        let hand = await c.call<HandView>("game_create", {
          players: 2,
          stackBb: depth,
          positionMode: "fixed",
          fixedPosition: 1,
        });
        assert.equal(hand.actor, hand.hero);
        const sequence = hand.events.length;
        hand = await c.call("game_act", {
          handId: hand.id,
          handRevision: hand.revision,
          kind: "fold",
        });
        assert(hand.complete);
        let report: ReviewReport | undefined;
        for (let i = 0; i < 60; i++) {
          report = await c.call<ReviewReport>("game_review_report", {
            handId: hand.id,
          });
          if (report.status === "completed") break;
          await wait(50);
        }
        assert.equal(report?.status, "completed");
        const node = report!.nodes.find((n) => n.sequence === sequence)!;
        assert.equal(node.status, "completed", node.reason);
        assert.equal(node.quality, "bounded-model-reference");
        assert.equal(node.reference?.hash, imported.hash);
        assert.equal(typeof node.gapBb, "number");
        assert(Number.isFinite(node.gapBb));
        saved.push({
          id: hand.id,
          hash: imported.hash,
          sequence,
          gap: node.gapBb!,
        });
      }
      await c.close();
      c = await connection(directory);
      assert.equal(
        (await c.call<StrategySummary[]>("game_strategy_list")).filter(
          (s) => s.status === "accepted",
        ).length,
        4,
      );
      for (const entry of saved) {
        const report = await c.call<ReviewReport>("game_review_report", {
          handId: entry.id,
        });
        const node = report.nodes.find((n) => n.sequence === entry.sequence)!;
        assert.equal(node.reference?.hash, entry.hash);
        assert.equal(node.gapBb, entry.gap);
      }
    } finally {
      await c.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
