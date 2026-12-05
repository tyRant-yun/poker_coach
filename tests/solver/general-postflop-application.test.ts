import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore } from "../../runtime/store.ts";
import { hash } from "../../runtime/store.ts";
import { validateRealArtifacts } from "../../runtime/analysis/native-projection.ts";
import { fingerprintFile } from "../../runtime/blob-file.ts";
import type {
  RealCase,
  RealJob,
  RealSolution,
  RealSpec,
} from "../../src/modules/analysis/real-domain.ts";
import {
  solverModel,
  usesTypedPath,
  usesPagedPath,
  usesNativeFile,
} from "../../contracts/solver/model-capabilities.ts";

for (const version of [8, 9] as const)
  test(
    `schema${version}: real multi-street solves retain independent values, typed pages, saved context and recovery`,
    { timeout: 120000 },
    async () => {
      const directory = mkdtempSync(join(tmpdir(), "riverline-general8-app-"));
      let service = new AnalysisService(new DiskStore(directory, "local"));
      const raw = (tool: string, input: Record<string, unknown> = {}) =>
        service.executeAsync(tool, {
          workspaceId: "local",
          requestId: crypto.randomUUID(),
          expectedRevision: service.state.revision,
          ...input,
        });
      const call = async <T>(
        tool: string,
        input: Record<string, unknown> = {},
      ) => {
        const result = await raw(tool, input);
        assert(result.ok, JSON.stringify(result));
        return result.data as T;
      };
      const solved: { id: string; board: string[]; value: number }[] = [];
      try {
        assert.equal(solverModel(8).worker, "worker-general-postflop-page");
        assert.throws(() => solverModel(10));
        assert.equal(solverModel(8).maxMemoryBytes, 2147483648);
        assert.equal(solverModel(9).maxMemoryBytes, 4294967296);
        const capabilities = await call<any>("real_capabilities");
        assert.equal(
          capabilities.models.find((m: any) => m.version === 9)?.maxMemoryBytes,
          4294967296,
        );
        assert.equal(
          capabilities.models.find((m: any) => m.version === 8)?.maxMemoryBytes,
          2147483648,
        );
        assert.equal(
          capabilities.limits.compressedPostflopRealtimeQualified,
          false,
        );

        for (const fixture of [
          {
            board: ["2c", "3d", "7h", "9s", "Jc"],
            ranges: [{ AcAd: 10000, QcQd: 5000 }, { KcKd: 10000 }],
            value: 16 / 9,
            riverBet: "100c",
          },
          {
            board: ["2c", "3d", "7h", "9s"],
            ranges: [{ AcAd: 10000 }, { KcKd: 10000 }],
            value: (2 * 42) / 44,
            riverBet: "50%,100%",
          },
          {
            board: ["As", "Ks", "Qs"],
            ranges: [{ JsTs: 10000 }, { "7c7d": 10000 }],
            value: 2,
            riverBet: "100c",
          },
        ]) {
          const c = await call<RealCase>("real_case_create", {
            name: "schema8 independent oracle",
            board: fixture.board,
            pot: 200,
            stack: 1000,
            betPercent: "50",
            ranges: fixture.ranges,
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
                  {
                    bet: fixture.riverBet,
                    raise: fixture.board.length === 4 ? "200c1r" : "",
                  },
                  {
                    bet: fixture.board.length === 4 ? "25%,75%" : "",
                    raise: fixture.board.length === 4 ? "200c1r" : "",
                  },
                ],
              },
            },
          });
          const lock = await raw("real_spec_create", {
            caseId: c.ref.id,
            publicBetLock: { path: [], combos: Object.keys(fixture.ranges[0]) },
          });
          assert(!lock.ok && lock.code === "UNSUPPORTED_INPUT");
          const spec = await call<RealSpec>("real_spec_create", {
            caseId: c.ref.id,
            maxSeconds: 30,
            maxIterations: 10000,
            targetNashConvPotFraction: 0.00001,
          });
          assert.equal(spec.valueModel, solverModel(version).valueModel);
          assert.equal(
            spec.scope,
            fixture.board.length === 5
              ? "given-range-river-subgame"
              : fixture.board.length === 4
                ? "given-range-turn-subgame"
                : "given-range-flop-subgame",
          );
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
            n < 2000;
            n++
          ) {
            await wait(20);
            job = await call<RealJob>("real_analysis_get", {
              jobId: job.ref.id,
            });
          }
          assert.equal(job.status, "completed", JSON.stringify(job));
          const solution = Object.values(service.state.real!.solutions).find(
            (s) => s.spec.id === spec.ref.id,
          )!;
          assert.equal(
            solution.quality,
            "target-met",
            JSON.stringify({ board: fixture.board, solution }),
          );
          assert.equal(solution.queryModel, solverModel(version).queryModel);
          const wrongTool = await raw("real_solution_query", {
            solutionId: solution.ref.id,
            path: [],
            player: 0,
          });
          assert(
            !wrongTool.ok && wrongTool.code === "UNSUPPORTED_INPUT",
            "schema8 must not enter legacy numeric-path reads",
          );
          if (fixture.board.length === 5) {
            const corrupt = structuredClone(service.state);
            corrupt.real!.solutions = { [solution.ref.id]: solution };
            const summaryArtifact = corrupt.artifacts[solution.summary.id];
            const summary = JSON.parse(
              service.store.getBytes(summaryArtifact.hash).toString(),
            );
            summary.targetModel = "hu-wide-postflop/7";
            assert.throws(
              () =>
                validateRealArtifacts(
                  corrupt,
                  (r) =>
                    r.id === solution.summary.id
                      ? Buffer.from(JSON.stringify(summary))
                      : service.store.getBytes(corrupt.artifacts[r.id].hash),
                  (r) =>
                    fingerprintFile(
                      join(directory, "blobs", corrupt.artifacts[r.id].hash),
                      solverModel(version).maxMemoryBytes,
                    ),
                ),
              /model or quality binding differs/,
            );
          }
          assert(
            usesTypedPath(solution.queryModel) &&
              usesPagedPath(solution.queryModel) &&
              usesNativeFile(solution.queryModel),
          );
          const q = await call<any>("real_turn_solution_query", {
            solutionId: solution.ref.id,
            path: [],
            player: 0,
            inRangeOnly: true,
          });
          const value = q.items.reduce(
            (sum: number, r: any) => sum + r.evBb * r.conditionalProbability,
            0,
          );
          assert(
            Math.abs(value - fixture.value) < 0.001,
            `${value} != ${fixture.value}`,
          );
          if (fixture.board.length === 5) {
            // Independent best responses for the actual SAVED 2x2 value/bluff game.
            // AA always beats KK; QQ always loses. No native regret/EV routine is reused.
            const nuts = q.items.find(
                (r: any) => r.combo.includes("Ac") && r.combo.includes("Ad"),
              ).allocation[1],
              bluff = q.items.find(
                (r: any) => r.combo.includes("Qc") && r.combo.includes("Qd"),
              ).allocation[1],
              response = await call<any>("real_turn_solution_query", {
                solutionId: solution.ref.id,
                path: [{ kind: "action", index: 1 }],
                player: 1,
                inRangeOnly: true,
              }),
              defend = response.items[0].allocation[1],
              bestBettor =
                (2 / 3) * Math.max(100, 100 + 100 * defend) +
                (1 / 3) * Math.max(-100, 100 - 300 * defend),
              checked =
                (2 / 3) * (1 - nuts) * 100 + (1 / 3) * (1 - bluff) * -100,
              defenderCalls =
                checked + (2 / 3) * nuts * 200 + (1 / 3) * bluff * -200,
              defenderFolds =
                checked + (2 / 3) * nuts * 100 + (1 / 3) * bluff * 100,
              realizedExploitability =
                (bestBettor - Math.min(defenderCalls, defenderFolds)) / 2;
            assert(
              Math.abs(
                realizedExploitability - solution.exploitabilityBb * 100,
              ) < 0.00005,
              "reported quality matches independently measured best responses to the published compressed strategy",
            );
            assert(
              realizedExploitability <=
                (200 * spec.targetNashConvPotFraction) / 2 + 0.00005,
            );
          }
          let path: any[] = [];
          if (fixture.board.length < 5) {
            path = [
              { kind: "action", index: 0 },
              { kind: "action", index: 0 },
            ];
            const chance = await call<any>("real_turn_solution_query", {
              solutionId: solution.ref.id,
              path,
              player: 0,
            });
            assert.equal(chance.node.kind, "chance");
            assert(
              Math.abs(
                chance.node.chanceCards.reduce(
                  (s: number, c: any) => s + c.probability,
                  0,
                ) - 1,
              ) < 1e-6,
            );
            path.push({ kind: "deal", card: "4c" });
            if (fixture.board.length === 3)
              path.push(
                { kind: "action", index: 0 },
                { kind: "action", index: 0 },
                { kind: "deal", card: "5d" },
              );
            const river = await call<any>("real_turn_solution_query", {
              solutionId: solution.ref.id,
              path,
              player: 0,
            });
            assert.equal(river.node.board.length, 5);
            assert(
              river.node.actions.some((a: string) => a.startsWith("Bet(")),
              "future river keeps its actual menu",
            );
          }
          await call("real_browse_save", {
            view: {
              solution: solution.ref,
              path: [],
              turnPath: path,
              labels: [],
              player: 0,
              hand: "",
              hero: Object.keys(fixture.ranges[0])[0],
              metric: "strategy",
              showAll: false,
              offset: 0,
            },
          });
          solved.push({
            id: solution.ref.id,
            board: fixture.board,
            value: fixture.value,
          });
        }
        const backup = await call<any>("workspace_export");
        const archive = JSON.parse(
          service.store
            .getBytes(service.state.artifacts[backup.ref.id].hash)
            .toString(),
        );
        const before = hash(service.state.real!.solutions);
        service.close();
        service = new AnalysisService(new DiskStore(directory, "local"));
        assert.equal(hash(service.state.real!.solutions), before);
        for (const s of solved)
          await call<RealSolution>("real_solution_load", { solutionId: s.id });
        service.close();
        service = new AnalysisService(
          new DiskStore(join(directory, "restored"), "local"),
        );
        await call("workspace_import", { backup: archive });
        for (const s of solved) {
          const q = await call<any>("real_turn_solution_query", {
            solutionId: s.id,
            path: [],
            player: 0,
            inRangeOnly: true,
          });
          assert(
            Math.abs(
              q.items.reduce(
                (sum: number, r: any) =>
                  sum + r.evBb * r.conditionalProbability,
                0,
              ) - s.value,
            ) < 0.001,
          );
        }
      } finally {
        service.close();
        assert(directory.startsWith(join(tmpdir(), "riverline-general8-app-")));
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
