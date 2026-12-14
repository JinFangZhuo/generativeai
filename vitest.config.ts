import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // terminal output unchanged; also save a JSON copy for diagnosing flaky failures afterwards; file name carries a timestamp so consecutive runs don't overwrite each other
    reporters: ["default", "json"],
    outputFile: { json: `test-results/vitest-${new Date().toISOString().replace(/[:.]/g, "-")}.json` },
  },
});
