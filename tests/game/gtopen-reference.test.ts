import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  convertGtopen,
  type RawGtopen,
} from "../../scripts/convert-gtopen-reference.ts";
import { handClasses } from "../../src/modules/study/domain.ts";
import {
  derivePreflopRanges,
  validateStrategyPack,
} from "../../src/modules/play/strategy.ts";
import { StrategyService } from "../../runtime/analysis/strategy-service.ts";

// Synthetic conversion oracle only; never imported into the user's strategy library.
const provenance = {
  originalSha256: "a".repeat(64),
  exporterSha256: "b".repeat(64),
  realizationSha256:
    "3f3040ca917930fafa0c9ab8982c44d31513321f3e63d44f39b3d2157673bf18",
  modelSha256:
    "59e53db4909e8c13777f891d3c4de3d2faf0157b7158d564a1776b55ee8d9658",
  equitySha256:
    "78b4656ddace5efdb84c77811e9e7891982fb9180d9909a770e7ca4a28fd27ad",
};
function fixture(): RawGtopen {
  const classes = handClasses.map((h) => h.label).reverse();
  const call = classes.map((c) => (c === "AA" ? 0.73 : 0.25));
  return {
    schema: "riverline-gtopen-raw/2",
    leafBookkeeping: { pin: "exact", sum: "dealt", blocking: false },
    leafStats: { terminals: 1, nonzeroCorrections: 338 },
    evsBb: [
      0.3 * ((6 * 0.73 + 1320 * 0.25) / 1326) - 0.5,
      -(0.3 * ((6 * 0.73 + 1320 * 0.25) / 1326) - 0.5),
    ],
    upstreamCommit: "b589576b2ee19b9ca7ed188d25571c5e49e6a805",
    modelGrade: "approximate-leafnet-class-model",
    config: {
      positions: ["SB", "BB"],
      posts: [0.5, 1],
      stack: 20,
      rake_pct: 0,
      ante: 0,
      bb_ante: 0,
      card_removal: true,
      realization: "leafnet",
      leaf_net: "v4",
      max_raises: 5,
      limp: true,
      add_allin: true,
    },
    iteration: 1000,
    classes,
    gapsBb: [0.002, 0.003],
    trajectory: [{ iteration: 1000, leafDriftPotFraction: 0.0001 }],
    nodes: [
      {
        path: [],
        physicalBranchProbability: 1,
        actionEvBb: [classes.map(() => 0.3), classes.map(() => 0)],
        view: {
          kind: "action",
          actor: 0,
          actions: [
            { kind: "call", to: 1, freq: 0.25 },
            { kind: "fold", to: 0, freq: 0.75 },
          ],
          strategy: [...call, ...call.map((f) => 1 - f)],
          history: [],
        },
      },
      {
        path: [0],
        physicalBranchProbability: 0.25,
        actionEvBb: [classes.map(() => 0.2), classes.map(() => 0.4)],
        view: {
          kind: "action",
          actor: 1,
          actions: [
            { kind: "check", to: 0, freq: 0.6 },
            { kind: "raise", to: 3, freq: 0.4 },
          ],
          strategy: [...classes.map(() => 0.6), ...classes.map(() => 0.4)],
          history: [
            {
              chosen: 0,
              actions: [
                { kind: "call", to: 1, freq: 0.25 },
                { kind: "fold", to: 0, freq: 0.75 },
              ],
            },
          ],
        },
      },
    ],
  };
}

test("fixed-source conversion expands an explicitly permuted 169-class export to all 1326 physical combos and exact BB/SB paths", () => {
  const pack = convertGtopen(fixture(), provenance);
  assert.equal(pack.schema, "riverline-strategy/3");
  assert.equal(pack.rules.stackCentibb, 2000);
  assert.equal(Object.keys(pack.rootRanges[0]).length, 1326);
  assert.equal(Object.keys(pack.nodes[0].rows).length, 1326);
  assert.equal(pack.nodes[0].rows.AcAd.frequencies[0], 0.73);
  assert.equal(pack.nodes[0].rows.AhAs.frequencies[0], 0.73);
  assert.equal(pack.nodes[0].rows.AcKc.frequencies[0], 0.25);
  assert.deepEqual(pack.nodes[1].path, [{ position: "BTN/SB", kind: "call" }]);
  assert.equal(pack.nodes[1].actions[1].amount, 300);
  assert.equal(pack.nodes[0].validation?.status, "qualified");
});

test("unconverged or drifting model exports remain candidates and cannot be accepted", () => {
  const directory = mkdtempSync(join(tmpdir(), "reference-quality-"));
  const service = new StrategyService(directory);
  try {
    for (const change of ["gap", "drift"]) {
      const raw = fixture();
      if (change === "gap") raw.gapsBb = [0.03, 0];
      else raw.trajectory[0].leafDriftPotFraction = 0.002;
      const pack = convertGtopen(raw, provenance);
      assert(pack.nodes.every((n) => n.validation?.status === "not-converged"));
      const imported = service.import(pack);
      assert.throws(
        () =>
          service.accept(
            imported.hash,
            "仅用于验证实际质量失败时不能接纳此合成测试，不是产品策略",
          ),
        /质量门/,
      );
    }
  } finally {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rare branches expose their quality state but no strategy answer and cannot condition later ranges", () => {
  const raw = fixture();
  raw.nodes[1].physicalBranchProbability = 1e-6;
  const pack = convertGtopen(raw, provenance);
  assert.equal(pack.nodes[1].validation?.status, "low-reach");
  assert.throws(
    () =>
      derivePreflopRanges(pack, [
        ...pack.nodes[1].path,
        { position: "BB", kind: "check" },
      ]),
    /未达质量/,
  );
  const directory = mkdtempSync(join(tmpdir(), "reference-reach-"));
  const service = new StrategyService(directory);
  try {
    const summary = service.import(pack),
      query = service.query(summary.hash, pack.nodes[1].path, "AcAd");
    assert.equal(query.availability, "quality-insufficient");
    assert.equal("row" in query, false);
  } finally {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
  const forged = structuredClone(pack);
  forged.nodes[1].validation!.status = "qualified";
  assert.throws(() => validateStrategyPack(forged), /罕见路径/);
});

test("conversion refuses wrong source, rake, non-centibb amounts, missing parents, malformed frequencies and EV origins", () => {
  assert.throws(
    () =>
      convertGtopen(fixture(), { ...provenance, modelSha256: "c".repeat(64) }),
    /摘要/,
  );
  for (const corrupt of [
    (r: RawGtopen) => {
      r.config.rake_pct = 5;
    },
    (r: RawGtopen) => {
      r.nodes[1].view.actions[1].to = 3.005;
    },
    (r: RawGtopen) => {
      r.nodes[0].view.strategy![0] = 0.9;
    },
    (r: RawGtopen) => {
      r.nodes[0].actionEvBb![1][0] = 0.1;
    },
    (r: RawGtopen) => {
      r.nodes[1].path = [9];
    },
  ]) {
    const r = fixture();
    corrupt(r);
    assert.throws(() => convertGtopen(r, provenance));
  }
});
