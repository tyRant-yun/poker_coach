import { defineConfig, devices } from "@playwright/test";
import {
  isolatedDataDirectory,
  currentJourneys,
  allJourneys,
} from "./scripts/e2e-plan";
import { randomUUID } from "node:crypto";
export function journeyConfig(
  testMatch = currentJourneys.map((name) => `${name}.spec.ts`),
  port = 5217,
  timeout = 60000,
) {
  const single = process.env.RIVERLINE_E2E_JOURNEY;
  if (single && !allJourneys.includes(single as (typeof allJourneys)[number]))
    throw Error("Unknown isolated journey");
  if (single) testMatch = [`${single}.spec.ts`];
  const data = isolatedDataDirectory(
    process.env.RIVERLINE_E2E_DATA ??
      `.artifacts/test-runs/direct-${randomUUID()}/data`,
  );
  const address = `http://127.0.0.1:${port}`;
  process.env.RIVERLINE_RUNTIME = address;
  return defineConfig({
    testDir: "./tests/journeys",
    testMatch,
    workers: 1,
    fullyParallel: false,
    timeout,
    metadata: { isolatedDataDirectory: data },
    outputDir: isolatedDataDirectory(
      process.env.RIVERLINE_E2E_OUTPUT ??
        `.artifacts/test-runs/direct-${randomUUID()}/results`,
    ),
    reporter: "list",
    use: {
      ...devices["Desktop Chrome"],
      baseURL: address,
      viewport: { width: 1440, height: 1000 },
      trace: "retain-on-failure",
      screenshot: "only-on-failure",
    },
    webServer: {
      command: "node --import tsx runtime/server.ts --serve",
      url: address + "/api/analysis/health",
      reuseExistingServer: false,
      timeout:
        single &&
        ["wide-flow", "research-navigation"].includes(single) &&
        process.env.RIVERLINE_H05_DIRECTORY
          ? 180000
          : 30000,
      env: {
        RIVERLINE_PORT: String(port),
        RIVERLINE_DATA: data,
        RIVERLINE_WORKSPACE: "local",
      },
    },
  });
}
