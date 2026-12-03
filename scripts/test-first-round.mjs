import { spawn } from "node:child_process";
const args =
  process.platform === "win32" &&
  process.versions.node.startsWith("24.") &&
  process.env.RIVERLINE_BROWSER_JIT !== "1"
    ? ["--no-sparkplug", "--no-maglev", "--no-turbofan"]
    : [];
// Local compatibility setting, not a diagnosis of the recorded Windows fast-fail.
let child;
let stopped = false;
const run = (selection) =>
  new Promise((resolve) => {
    child = spawn(
      process.execPath,
      [
        ...args,
        "node_modules/@playwright/test/cli.js",
        "test",
        "--config",
        "playwright.first-round.config.ts",
        ...selection,
      ],
      { stdio: "inherit", windowsHide: true },
    );
    child.on("error", (error) => {
      console.error(error.message);
      resolve(1);
    });
    child.on("exit", (code) => {
      resolve(code ?? 1);
    });
  });
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    stopped = true;
    child?.kill();
  });

const selection = process.argv.slice(2);
if (!selection.length && process.env.RIVERLINE_ALL_JOURNEYS !== "1") {
  // A new service/data directory per journey file prevents jobs and large native
  // artifacts from changing the next file's privacy, queue or export boundaries.
  const files = [
    "af",
    "bot-review",
    "m1",
    "practice-table",
    "real-solver",
    "research-navigation",
    "round2",
    "sixmax-bot",
    "whole-hand",
    "wide-flow",
  ];
  let failures = 0;
  for (const name of files) {
    if (stopped) break;
    console.log(`\nJourney workspace: ${name}`);
    const code = await run([`tests/journeys/${name}.spec.ts`]);
    if (code) failures++;
  }
  console.log(
    `\nIsolated journey files: ${files.length - failures} completed with exit 0, ${failures} failed (test-level skips reported separately)${stopped ? ", interrupted" : ""}`,
  );
  process.exitCode = failures || stopped ? 1 : 0;
} else process.exitCode = await run(selection);
