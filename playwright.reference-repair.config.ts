import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/journeys",
  testMatch: "reference-repair.spec.ts",
  workers: 1,
  timeout: 180000,
  reporter: "list",
  outputDir: ".artifacts/reference-repair-browser",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:5193",
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node --import tsx runtime/server.ts --serve",
    url: "http://127.0.0.1:5193/api/analysis/health",
    reuseExistingServer: false,
    timeout: 30000,
    env: {
      RIVERLINE_PORT: "5193",
      RIVERLINE_WORKSPACE: "local",
      RIVERLINE_DATA: `.data/validation/reference-repair-${Date.now()}`,
    },
  },
});
