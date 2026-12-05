import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { copyWorkspaceFixture } from "../tests/helpers/workspace-fixture.ts";
import { copyAcceptedStrategies } from "../tests/helpers/accepted-strategy-fixture.ts";
import { randomUUID } from "node:crypto";
import {
  assertJourneyInventory,
  journeyPlan,
  journeyExitCode,
} from "./e2e-plan.ts";

assertJourneyInventory();
const plan = journeyPlan(
  process.argv.slice(2),
  process.env.RIVERLINE_ALL_JOURNEYS === "1",
);
if (plan.forwarded.includes("--list")) {
  console.log(JSON.stringify(plan, null, 2));
  process.exit(0);
}
const directory = resolve(
  `.artifacts/test-runs/e2e-${Date.now()}-${randomUUID()}`,
);
mkdirSync(directory, { recursive: true });
const tiers =
  process.platform === "win32" &&
  process.versions.node.startsWith("24.") &&
  process.env.RIVERLINE_BROWSER_JIT !== "1"
    ? ["--no-sparkplug", "--no-maglev", "--no-turbofan"]
    : [];
let child,
  stopped = false;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    stopped = true;
    if (process.platform === "win32" && child?.pid)
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      }).on("error", () => child?.kill());
    else child?.kill();
  });
const records = [];
const totals = { passed: 0, failed: 0, skipped: 0, flaky: 0 };
let failures = 0;
for (const name of plan.files) {
  if (stopped) break;
  console.log(`\nJourney workspace: ${name}`);
  const result = resolve(directory, `${name}.json`);
  if (name === "solver-policy") {
    if (!process.env.RIVERLINE_POLICY_STRATEGIES)
      throw Error(
        "Solver policy journey requires RIVERLINE_POLICY_STRATEGIES with genuine accepted sources",
      );
    await copyAcceptedStrategies(
      process.env.RIVERLINE_POLICY_STRATEGIES,
      resolve(directory, name, "data"),
    );
  }
  if (
    ["wide-flow", "research-navigation"].includes(name) &&
    process.env.RIVERLINE_H05_DIRECTORY
  )
    copyWorkspaceFixture(
      join(process.env.RIVERLINE_H05_DIRECTORY, "workspace"),
      resolve(directory, name, "data"),
    );
  const code = await new Promise((done) => {
    child = spawn(
      process.execPath,
      [
        ...tiers,
        "node_modules/@playwright/test/cli.js",
        "test",
        "--config",
        "playwright.config.ts",
        `tests/journeys/${name}.spec.ts`,
        ...plan.forwarded,
        "--pass-with-no-tests",
        "--reporter=list,./scripts/e2e-reporter.ts",
      ],
      {
        stdio: "inherit",
        windowsHide: true,
        env: {
          ...process.env,
          RIVERLINE_E2E_JOURNEY: name,
          RIVERLINE_E2E_DATA: resolve(directory, name, "data"),
          RIVERLINE_E2E_OUTPUT: resolve(directory, name, "results"),
          RIVERLINE_E2E_RESULT: result,
        },
      },
    );
    child.on("error", (e) => {
      console.error(e.message);
      done(1);
    });
    child.on("exit", (value) => done(value ?? 1));
  });
  let evidence;
  try {
    evidence = JSON.parse(readFileSync(result, "utf8"));
  } catch {
    evidence = {
      status: "missing-report",
      passed: 0,
      failed: 0,
      skipped: 0,
      flaky: 0,
      tests: [],
    };
  }
  const bad = code !== 0 || evidence.status !== "passed";
  if (bad) failures++;
  for (const key of Object.keys(totals)) totals[key] += evidence[key] ?? 0;
  records.push({ name, exitCode: code, ...evidence });
  writeFileSync(
    resolve(directory, "summary.json"),
    JSON.stringify(
      {
        suite: plan.suite,
        planned: plan.files,
        stopped,
        ...totals,
        failedFiles: failures,
        records,
      },
      null,
      2,
    ) + "\n",
  );
}
const found = totals.passed + totals.failed + totals.flaky;
console.log(
  `\nBrowser tests: ${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped, ${totals.flaky} flaky; ${failures} file failures. Evidence: ${directory}`,
);
if (!found)
  console.error(
    "No browser checks executed (no matches or only skips); this is not a successful gate.",
  );
process.exitCode = journeyExitCode(totals, failures, stopped);
