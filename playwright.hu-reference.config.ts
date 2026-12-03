import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/journeys",
  testMatch: "hu-reference.spec.ts",
  workers: 1,
  timeout: 120000,
  reporter: "list",
  outputDir: ".artifacts/hu-reference-entry-20261203",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:5191",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node --import tsx runtime/server.ts --serve",
    url: "http://127.0.0.1:5191/api/analysis/health",
    reuseExistingServer: false,
    timeout: 30000,
    env: {
      RIVERLINE_PORT: "5191",
      RIVERLINE_DATA:
        process.env.RIVERLINE_E2E_DATA ??
        ".data/validation/hu-reference-entry-20261203-r1",
      RIVERLINE_WORKSPACE: "local",
    },
  },
});
