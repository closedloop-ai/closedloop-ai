import path from "node:path";
import {
  pinnedReporters,
  resolveLaneWorkers,
  shardFromEnv,
} from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    reporters: pinnedReporters(),
    maxWorkers: resolveLaneWorkers(),
    ...shardFromEnv(),
    globals: true,
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
  },
  resolve: {
    alias: {
      "@repo/cost": path.resolve(import.meta.dirname, "../cost/src"),
      "@repo/loops-api": path.resolve(import.meta.dirname, "../loops-api/src"),
      "@closedloop-ai/telemetry-contract/sync": path.resolve(
        import.meta.dirname,
        "../telemetry-contract/sync.ts"
      ),
      "@closedloop-ai/telemetry-contract": path.resolve(
        import.meta.dirname,
        "../telemetry-contract/src"
      ),
    },
  },
});
