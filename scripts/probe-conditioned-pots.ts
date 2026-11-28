import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { AnalysisService } from "../runtime/service.ts";
import { DiskStore, hash } from "../runtime/store.ts";
import { Rules } from "../runtime/game/rules.ts";
import { validateStrategyPack } from "../src/modules/play/strategy.ts";
import {
  prepareFlopReview,
  flopCaseFromCandidate,
} from "../runtime/game/flop-review-input.ts";
import type { GameAction, HandView } from "../src/modules/play/domain.ts";
const directory = resolve(process.argv[2] ?? ".artifacts/hu-h05-pots-20261127");
mkdirSync(directory, { recursive: true });
const depths = (process.argv[3] ?? "100").split(",").map(Number);
assert(
  depths.length > 0 && depths.every((d) => [100, 50, 30, 20].includes(d)),
  "choose actual HU depths",
);
const pots = (process.argv[4] ?? "3bet,4bet,limp").split(",");
assert(
  pots.length > 0 &&
    pots.every((p) => ["open-call", "3bet", "4bet", "limp"].includes(p)),
  "choose declared public pots",
);
const sourceDirectory = resolve(
  process.env.RIVERLINE_REFERENCE_DIRECTORY ??
    "../.baseline-recovery/external/gtopen-hu-initial",
);

const head = [
  "Ac",
  "Ad",
  "Kc",
  "Kd",
  "9s",
  "2c",
  "7d",
  "Jh",
  "8c",
  "3s",
  "8d",
  "4s",
];
const deck = [
  ...head,
  ...[..."23456789TJQKA"]
    .flatMap((r) => [..."cdhs"].map((s) => r + s))
    .filter((c) => !head.includes(c)),
];
const service = new AnalysisService(
  new DiskStore(join(directory, "workspace"), "local"),
);
const rules = new Rules();
const call = async (name: string, input: Record<string, unknown>) => {
  const r = await service.executeAsync(name, {
    workspaceId: "local",
    expectedRevision: service.state.revision,
    requestId: crypto.randomUUID(),
    ...input,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  return (r as { data: any }).data;
};
const receipts: any[] = [];
try {
  for (const depth of depths) {
    const pack = validateStrategyPack(
      JSON.parse(
        readFileSync(
          join(sourceDirectory, `hu-${depth}bb-final-2000.pack.json`),
          "utf8",
        ),
      ),
    );
    for (const name of pots) {
      const actions: GameAction[] =
        name === "limp"
          ? [
              { actor: 1, kind: "call" },
              { actor: 0, kind: "check" },
            ]
          : name === "open-call"
            ? [
                { actor: 1, kind: "raise", amount: 250 },
                { actor: 0, kind: "call" },
              ]
            : name === "3bet"
              ? [
                  { actor: 1, kind: "raise", amount: 250 },
                  { actor: 0, kind: "raise", amount: 1000 },
                  { actor: 1, kind: "call" },
                ]
              : [
                  { actor: 1, kind: "raise", amount: 250 },
                  { actor: 0, kind: "raise", amount: 1000 },
                  {
                    actor: 1,
                    kind: "raise",
                    amount: depth <= 30 ? depth * 100 : 2200,
                  },
                  { actor: 0, kind: "call" },
                ];
      const {
        holes,
        shown: _shown,
        ...safe
      } = await rules.replay({
        players: 2,
        deck,
        actions,
        stacks: [depth * 100, depth * 100],
      });
      const root: HandView = {
        ...safe,
        id: crypto.randomUUID(),
        number: 1,
        revision: 0,
        hero: 0,
        heroCards: holes[0],
        revealed: [],
        marks: [],
        decisions: [],
        stackBb: depth as 100 | 50 | 30 | 20,
      };
      const base = Math.min(
        Math.round(root.pot / 2),
        Math.floor(root.stacks[0] / 7),
      );
      const candidate = prepareFlopReview(
        {
          root,
          snapshot: root,
          prefix: [],
          sequence: actions.length,
          chosen: { actor: 0, kind: "check" },
        },
        pack,
        hash(pack),
        {
          flopBets: [base, base],
          turnBets: [2 * base, 2 * base],
          riverBets: [4 * base, 4 * base],
        },
        6,
      );
      assert.equal(candidate.status, "needs-native-preflight");
      if (candidate.status !== "needs-native-preflight")
        throw Error(candidate.status);
      const c = await call(
        "real_case_create",
        flopCaseFromCandidate(`H05 actual ${depth}BB ${name}`, candidate)!,
      );
      const spec = await call("real_spec_create", {
        caseId: c.ref.id,
        maxSeconds: 600,
        maxIterations: 100000,
      });
      const preflight = await call("real_preflight", { specId: spec.ref.id });
      assert(preflight.supported);
      const start = performance.now();
      let j = await call("real_analysis_start", { specId: spec.ref.id }),
        last = -1;
      console.log(
        JSON.stringify({
          depth,
          name,
          started: true,
          counts: candidate.capacity.positiveCombos,
          estimatedBytes: preflight.estimatedBytes,
        }),
      );
      while (
        !["completed", "failed", "cancelled", "interrupted"].includes(j.status)
      ) {
        await wait(1000);
        j = await call("real_analysis_get", { jobId: j.ref.id });
        if (j.iterations !== last) {
          last = j.iterations;
          console.log(
            JSON.stringify({
              depth,
              name,
              status: j.status,
              iterations: j.iterations,
              exploitabilityBb: j.exploitabilityBb,
              elapsedMs: Math.round(performance.now() - start),
            }),
          );
        }
      }
      if (j.status !== "completed") {
        receipts.push({
          depth,
          name,
          source: candidate.source,
          job: j,
          elapsedMs: performance.now() - start,
        });
        writeFileSync(
          join(directory, "receipts.json"),
          JSON.stringify({ runs: receipts }, null, 2),
        );
        throw Error(j.error ?? j.status);
      }
      const solution = await call("real_solution_load", {
        solutionId: j.result.id,
      });
      const q = await call("real_turn_solution_query", {
        solutionId: solution.ref.id,
        offset: 1175,
        limit: 1,
      });
      receipts.push({
        depth,
        name,
        source: candidate.source,
        case: c.ref,
        spec: spec.ref,
        job: j,
        solution,
        native: service.state.artifacts[solution.native.id],
        preflight,
        page: { total: q.total, rows: q.items.length },
        elapsedMs: Math.round(performance.now() - start),
      });
      writeFileSync(
        join(directory, "receipts.json"),
        JSON.stringify({ runs: receipts }, null, 2) + "\n",
      );
      console.log(
        JSON.stringify({
          depth,
          name,
          completed: true,
          quality: solution.quality,
          elapsedMs: performance.now() - start,
        }),
      );
    }
  }
} finally {
  rules.close();
  service.close();
}
