import { referenceSkip } from "../helpers/reference-requirements.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Rules } from "../../runtime/game/rules.ts";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore, hash } from "../../runtime/store.ts";
import { validateStrategyPack } from "../../src/modules/play/strategy.ts";
import {
  prepareFlopReview,
  flopCaseFromCandidate,
} from "../../runtime/game/flop-review-input.ts";
import type { GameAction, HandView } from "../../src/modules/play/domain.ts";

test(
  "H05 actual four-depth limp/open/3bet/4bet histories retain source ranges and declare rare or all-in limits before native preflight",
  { timeout: 60000, skip: referenceSkip("RIVERLINE_REFERENCE_DIRECTORY") },
  async () => {
    const evidence: any[] = [];
    const rules = new Rules();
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
    try {
      for (const depth of [100, 50, 30, 20]) {
        const pack = validateStrategyPack(
          JSON.parse(
            readFileSync(
              join(
                process.env.RIVERLINE_REFERENCE_DIRECTORY!,
                `hu-${depth}bb-final-2000.pack.json`,
              ),
              "utf8",
            ),
          ),
        );
        const directory = mkdtempSync(join(tmpdir(), "source-flop-"));
        const service = new AnalysisService(new DiskStore(directory, "local"));
        const call = async (name: string, input: Record<string, unknown>) => {
          const r = await service.executeAsync(name, {
            workspaceId: "local",
            requestId: crypto.randomUUID(),
            expectedRevision: service.state.revision,
            ...input,
          });
          assert.equal(r.ok, true, JSON.stringify(r));
          return (r as { data: any }).data;
        };
        try {
          for (const name of ["limp", "open-call", "3bet", "4bet"]) {
            const actions: GameAction[] =
              name === "limp"
                ? [
                    { actor: 1, kind: "call" },
                    { actor: 0, kind: "check" },
                  ]
                : [
                    { actor: 1, kind: "raise", amount: 250 },
                    { actor: 0, kind: "call" },
                  ];
            if (name === "3bet" || name === "4bet")
              actions.splice(
                1,
                1,
                { actor: 0, kind: "raise", amount: 1000 },
                { actor: 1, kind: "call" },
              );
            if (name === "4bet")
              actions.splice(
                2,
                1,
                {
                  actor: 1,
                  kind: "raise",
                  amount: depth <= 30 ? depth * 100 : 2200,
                },
                { actor: 0, kind: "call" },
              );
            const state = await rules.replay({
              players: 2,
              deck,
              actions,
              stacks: [depth * 100, depth * 100],
            });
            if (state.complete) {
              assert(name === "4bet" && depth <= 30);
              evidence.push({
                depth,
                name,
                status: "all-in-no-postflop-decision",
                packHash: hash(pack),
              });
              continue;
            }
            const { holes, shown: _shown, ...safe } = state;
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
            assert.equal(root.board.length, 3);
            assert.equal(root.actor, 0);
            const stack = root.stacks[0],
              base = Math.min(Math.round(root.pot / 2), Math.floor(stack / 7));
            const tree = {
              flopBets: [base, base] as [number, number],
              turnBets: [base * 2, base * 2] as [number, number],
              riverBets: [base * 4, base * 4] as [number, number],
            };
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
              tree,
              6,
            );
            if (depth === 50 && name === "4bet") {
              assert.equal(candidate.status, "quality-insufficient");
              evidence.push({
                depth,
                name,
                status: candidate.status,
                packHash: hash(pack),
              });
              continue;
            }
            assert.equal(candidate.status, "needs-native-preflight");
            if (candidate.status !== "needs-native-preflight")
              assert.fail(candidate.status);
            assert.deepEqual(candidate.capacity.positiveCombos, [1176, 1176]);
            const c = await call(
              "real_case_create",
              flopCaseFromCandidate(`H05 ${depth}BB ${name}`, candidate)!,
            );
            const spec = await call("real_spec_create", {
              caseId: c.ref.id,
              maxSeconds: 600,
            });
            const preflight = await call("real_preflight", {
              specId: spec.ref.id,
            });
            assert.equal(preflight.supported, true, preflight.reason);
            evidence.push({
              depth,
              name,
              status: "full-range-native-preflight",
              packHash: hash(pack),
              rangeHash: candidate.source.rangeHash,
              counts: candidate.capacity.positiveCombos,
              estimatedBytes: preflight.estimatedBytes,
              pot: root.pot,
              stack,
            });
          }
        } finally {
          service.close();
          rmSync(directory, { recursive: true, force: true });
        }
      }
    } finally {
      rules.close();
    }
    mkdirSync(".artifacts/hu-h05", { recursive: true });
    writeFileSync(
      ".artifacts/hu-h05/source-coverage.json",
      JSON.stringify({ cases: evidence }, null, 2) + "\n",
    );
  },
);
