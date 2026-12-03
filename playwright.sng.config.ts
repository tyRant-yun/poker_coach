import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/journeys",
  testMatch: "sng.spec.ts",
  workers: 1,
  timeout: 120000,
  reporter: "list",
  outputDir: ".artifacts/sng-20261203-browser",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:5192",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node --import tsx runtime/server.ts --serve",
    url: "http://127.0.0.1:5192/api/analysis/health",
    reuseExistingServer: false,
    env: {
      RIVERLINE_PORT: "5192",
      RIVERLINE_DATA: `.data/validation/sng-${Date.now()}`,
      RIVERLINE_WORKSPACE: "local",
    },
    timeout: 30000,
  },
});
