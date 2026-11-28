import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  validateStrategyPack,
  derivePreflopRanges,
} from "../src/modules/play/strategy.ts";
import { hash } from "../runtime/store.ts";

const [packPath, outputPath] = process.argv.slice(2);
if (!outputPath)
  throw Error("usage: probe-conditioned-flop.ts pack.json new-input.json");
const pack = validateStrategyPack(JSON.parse(readFileSync(packPath, "utf8")));
const path = [
  { position: "BTN/SB" as const, kind: "raise" as const, amount: 250 },
  { position: "BB" as const, kind: "call" as const },
];
const board = ["2c", "7d", "Jh"];
const lineage = derivePreflopRanges(pack, path, board);
const input = {
  schemaVersion: 5,
  caseId: `conditioned-${pack.rules.stackCentibb / 100}bb-${hash(pack).slice(0, 16)}`,
  board,
  pot: 500,
  stack: pack.rules.stackCentibb - 250,
  ranges: lineage.ranges,
  flopBets: [250, 250],
  turnBets: [500, 500],
  riverBets: [1000, 1000],
  limits: {
    maxIterations: 1000,
    targetExploitability: 0.1,
    maxMemoryBytes: 2147483648,
    maxSeconds: 120,
  },
};
const bytes = JSON.stringify(input);
writeFileSync(outputPath, bytes, { flag: "wx" });
const receipt = {
  purpose: "capacity-only, not a replayed hand",
  packHash: hash(pack),
  originalSha256: pack.source.originalSha256,
  path,
  board,
  positiveCombos: lineage.ranges.map(
    (r) => Object.values(r).filter((w) => w > 0).length,
  ),
  inputSha256: createHash("sha256").update(bytes).digest("hex"),
};
writeFileSync(
  outputPath + ".provenance.json",
  JSON.stringify(receipt, null, 2),
  { flag: "wx" },
);
console.log(JSON.stringify(receipt));
