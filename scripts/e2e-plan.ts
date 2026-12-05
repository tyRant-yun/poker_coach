import { readdirSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";

export const currentJourneys = [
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
  "sng",
  "reference-repair",
  "hu-reference",
  "solver-policy",
  "both-actions",
  "research-ux",
  "optimistic-practice",
] as const;
export const compatibilityJourneys = [
  "d01",
  "editor",
  "hero",
  "learning-agent",
  "product-complete",
  "research",
  "review-transfer",
  "solver",
  "teaching-storage",
  "teaching",
] as const;
export const allJourneys = [...currentJourneys, ...compatibilityJourneys];
export type JourneySuite = "current" | "compatibility" | "all";
export function assertJourneyInventory(directory = "tests/journeys") {
  const disk = readdirSync(directory)
    .filter((f) => f.endsWith(".spec.ts"))
    .map((f) => f.slice(0, -8))
    .sort();
  const registered = [...allJourneys].sort();
  if (
    new Set(registered).size !== registered.length ||
    disk.join() !== registered.join()
  )
    throw Error(
      "Browser test inventory drift: classify every .spec.ts in scripts/e2e-plan.ts",
    );
}
export function isolatedDataDirectory(value: string) {
  const full = resolve(value);
  const allowed = [resolve(".artifacts"), resolve(".data/validation")];
  if (
    !allowed.some((root) => {
      const delta = relative(root, full);
      return (
        delta !== "" &&
        !isAbsolute(delta) &&
        delta !== ".." &&
        !delta.startsWith("../") &&
        !delta.startsWith("..\\")
      );
    })
  )
    throw Error(
      "Browser tests require a child of .artifacts or .data/validation; user workspaces are forbidden",
    );
  return full;
}
export function journeyPlan(args: string[], allEnvironment = false) {
  let suite: JourneySuite = allEnvironment ? "all" : "current";
  const files: string[] = [],
    forwarded: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--suite" || arg.startsWith("--suite=")) {
      const name = arg === "--suite" ? args[++i] : arg.slice(8);
      if (!["current", "compatibility", "all"].includes(name))
        throw Error("Unknown browser suite");
      suite = name as JourneySuite;
    } else if (arg.endsWith(".spec.ts")) {
      const name = arg
        .replaceAll("\\", "/")
        .replace(/^tests\/journeys\//, "")
        .replace(/\.spec\.ts$/, "");
      if (!allJourneys.includes(name as (typeof allJourneys)[number]))
        throw Error(`Unregistered journey: ${arg}`);
      files.push(name);
    } else if (
      ["--config", "-c", "--reporter", "--output", "--workers"].some(
        (name) => arg === name || arg.startsWith(name + "="),
      )
    )
      throw Error(`Unsafe runner override: ${arg}`);
    else forwarded.push(arg);
  }
  return {
    suite,
    files: files.length
      ? [...new Set(files)]
      : suite === "all"
        ? [...allJourneys]
        : suite === "compatibility"
          ? [...compatibilityJourneys]
          : [...currentJourneys],
    forwarded,
  };
}

/** Skips and retry-only successes are evidence gaps, never successful executed gates. */
export function journeyExitCode(
  totals: { passed: number; failed: number; skipped: number; flaky: number },
  failedFiles: number,
  stopped: boolean,
) {
  return failedFiles ||
    stopped ||
    totals.failed ||
    totals.flaky ||
    totals.passed === 0
    ? 1
    : 0;
}
