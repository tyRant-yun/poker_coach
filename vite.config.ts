import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
const clientBuildId = new Date().toISOString();

export default defineConfig({
  define: {
    "import.meta.env.VITE_CLIENT_BUILD_ID": JSON.stringify(clientBuildId),
  },
  plugins: [
    react(),
    {
      name: "client-build-metadata",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "build.json",
          source: JSON.stringify({ id: clientBuildId }),
        });
      },
    },
  ],
  // Native builds, persisted work and generated HTML are not frontend sources.
  // In particular Playwright reports must not trigger full-page reloads mid-answer.
  server: {
    proxy: { "/api/analysis": "http://127.0.0.1:5174" },
    watch: {
      ignored: [
        "**/.artifacts/**",
        "**/.data/**",
        "**/engines/**",
        "**/.venv-rules/**",
        "**/playwright-report/**",
        "**/test-results/**",
        "**/coverage/**",
        "**/dist/**",
      ],
    },
  },
  optimizeDeps: { entries: ["index.html"] },
  preview: { proxy: { "/api/analysis": "http://127.0.0.1:5174" } },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: "vendor", test: /node_modules/ }] },
      },
    },
  },
  test: {
    include: ["tests/state/**/*.test.ts", "tests/runtime/**/*.test.ts"],
    environment: "node",
  },
});
