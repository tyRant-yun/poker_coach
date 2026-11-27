import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  validateStrategyPack,
  derivePreflopRanges,
} from "../src/modules/play/strategy.ts";
import { hash } from "../runtime/store.ts";
import type { RawGtopen } from "./convert-gtopen-reference.ts";

const [directory, output] = process.argv.slice(2);
if (!output)
  throw Error(
    "usage: audit-gtopen-reference.ts data-directory new-receipt.json",
  );
const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const runs = [];
for (const depth of [100, 50, 30, 20]) {
  const rawBytes = readFileSync(
    join(directory, `hu-${depth}bb-final-2000.raw.json`),
  );
  const packBytes = readFileSync(
    join(directory, `hu-${depth}bb-final-2000.pack.json`),
  );
  const raw = JSON.parse(rawBytes.toString()) as RawGtopen;
  const pack = validateStrategyPack(JSON.parse(packBytes.toString()));
  if (
    pack.source.originalSha256 !== sha(rawBytes) ||
    raw.nodes.length !== pack.nodes.length
  )
    throw Error("原件绑定错误");
  let checked = 0,
    maxDifference = 0;
  const coverage = [];
  for (let i = 0; i < pack.nodes.length; i++) {
    const node = pack.nodes[i];
    try {
      const result = derivePreflopRanges(pack, node.path);
      const difference = Math.abs(
        result.jointMass / (1326 * 1225) -
          raw.nodes[i].physicalBranchProbability,
      );
      maxDifference = Math.max(maxDifference, difference);
      if (difference > 1e-6) throw Error("实体组合到达率与独立类级求解器不符");
      checked++;
    } catch (error) {
      if (!(error instanceof Error && error.message.includes("未达质量门")))
        throw error;
    }
    coverage.push({
      path: node.path,
      status: node.validation!.status,
      branchProbability: node.validation!.branchProbability,
      minHistoryFrequency: node.validation!.minHistoryFrequency,
    });
  }
  runs.push({
    stackBb: depth,
    rawSha256: sha(rawBytes),
    packFileSha256: sha(packBytes),
    canonicalPackHash: hash(pack),
    nodes: pack.nodes.length,
    qualifiedNodes: pack.nodes.filter(
      (n) => n.validation?.status === "qualified",
    ).length,
    physicalReachNodesChecked: checked,
    maxPhysicalReachDifference: maxDifference,
    model: pack.source.model,
    coverage,
  });
}
const receipt = {
  date: "2026-11-27",
  status: "bounded-model-initial-reference-validated",
  runs,
  exclusions: [
    "Leafnet approximate postflop values, not complete poker GTO",
    "rare branches and tree-external sizes remain uncovered",
    "20k Monte Carlo equity cache only spot-checked independently, not all-pair certified",
    "full source-conditioned postflop solve acceptance remains H05",
  ],
};
writeFileSync(output, JSON.stringify(receipt, null, 2), { flag: "wx" });
console.log(JSON.stringify(runs.map(({ coverage, ...r }) => r)));
