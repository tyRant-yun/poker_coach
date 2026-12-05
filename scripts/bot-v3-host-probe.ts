import { cpus, totalmem, freemem, platform, release } from "node:os";
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { v3Request, v3Result } from "../tests/helpers/bot-v3-fixture.ts";
import { validateBotV3Result } from "../contracts/bot-v3.ts";
import { botV3Hash } from "../contracts/bot-v3-context.ts";

// Contract CPU/import probe only. Never relabel this as numerical-kernel performance.
const request = v3Request(),
  result = v3Result(request);
for (let i = 0; i < 50; i++) validateBotV3Result(request, result, 25);
const times: number[] = [];
for (let i = 0; i < 1000; i++) {
  const start = performance.now();
  validateBotV3Result(request, result, 25);
  times.push(performance.now() - start);
}
times.sort((a, b) => a - b);
const coldMs: number[] = [];
for (let i = 0; i < 5; i++) {
  const start = performance.now();
  const child = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      'import {v3Request,v3Result} from "./tests/helpers/bot-v3-fixture.ts"; import {validateBotV3Result} from "./contracts/bot-v3.ts";const r=v3Request();validateBotV3Result(r,v3Result(r),25);',
    ],
    { cwd: process.cwd(), encoding: "utf8", windowsHide: true, timeout: 10000 },
  );
  if (child.status !== 0) throw Error(child.stderr || String(child.error));
  coldMs.push(performance.now() - start);
}
const report = {
  format: "riverline-n01-host-probe/1",
  at: new Date().toISOString(),
  scope: "contract-validation-and-node-cold-import-only",
  host: {
    platform: platform(),
    release: release(),
    cpu: cpus()[0]?.model,
    logicalCpus: cpus().length,
    totalMemoryBytes: totalmem(),
    freeMemorySampleBytes: freemem(),
    node: process.version,
  },
  inputSha256: botV3Hash(request),
  syntheticCertificates: true,
  warm: {
    count: times.length,
    p50Ms: times[499],
    p95Ms: times[949],
    p99Ms: times[989],
  },
  cold: { count: coldMs.length, samplesMs: coldMs },
  rssSampleBytes: process.memoryUsage().rss,
  numericalKernelMeasured: false,
  processTreePeakRssMeasured: false,
  sixmaxTrainingMeasured: false,
  interpretation:
    "These measurements cannot pass compute-profile or strategy-quality gates. Existing service may be running on this host.",
};
const dir = resolve(".artifacts/bot-vnext-n01");
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, "host-probe.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report));
