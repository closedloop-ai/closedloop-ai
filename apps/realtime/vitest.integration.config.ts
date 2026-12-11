import { pinnedReporters } from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    reporters: pinnedReporters(),
    include: ["src/**/*.integration.test.ts"],
    exclude: ["dist/**", "node_modules/**"],
    globalSetup: ["src/__tests__/integration/announce-skips.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
