import { defineConfig } from "vitest/config";

import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    // Run tests against evidence sources, so a stale dist never masks a change.
    alias: {
      "@ai-self-test/evidence": fileURLToPath(new URL("../../packages/evidence/src/index.ts", import.meta.url)),
    },
  },
  test: {
    globals: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    passWithNoTests: true,
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/server.ts"],
      reporter: ["text-summary", "lcov", "json-summary"],
      // Floor, not target: CI fails if coverage regresses below what unit+integration reach today.
      thresholds: { statements: 65, branches: 55, functions: 65, lines: 68 },
    },
  },
});
