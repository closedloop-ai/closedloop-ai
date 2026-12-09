import { availableParallelism } from "node:os";
import path from "node:path";
import { laneWorkersFor, pinnedReporters } from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

const jsonSummaryPath = process.env.API_INTEGRATION_JSON_SUMMARY;
const CI_RUNNER_CORES = 4;

export default defineConfig({
  root: import.meta.dirname,
  test: {
    reporters: jsonSummaryPath
      ? [...pinnedReporters(), "json"]
      : pinnedReporters(),
    ...(jsonSummaryPath ? { outputFile: { json: jsonSummaryPath } } : {}),
    environment: "node",
    globals: true,
    maxWorkers: laneWorkersFor(
      Math.min(availableParallelism(), CI_RUNNER_CORES),
      1
    ),
    globalSetup: [
      path.resolve(
        import.meta.dirname,
        "./__tests__/support/integration/worker-databases.ts"
      ),
    ],
    setupFiles: [
      path.resolve(import.meta.dirname, "./__tests__/setup.ts"),
      path.resolve(
        import.meta.dirname,
        "./__tests__/support/integration/worker-database.setup.ts"
      ),
      path.resolve(
        import.meta.dirname,
        "./__tests__/support/integration/stored-value-marks.setup.ts"
      ),
    ],
    include: ["__tests__/integration/**/*.test.ts", "**/*.integration.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./"),
      "@repo/cost": path.resolve(
        import.meta.dirname,
        "../../packages/cost/src"
      ),
      "@repo/loops-api": path.resolve(
        import.meta.dirname,
        "../../packages/loops-api/src"
      ),
      "@closedloop-ai/loops-api": path.resolve(
        import.meta.dirname,
        "../../packages/loops-api/src"
      ),
      // Same shape as loops-api: source-consumed under `/src`, so its subpath
      // (`@repo/shared-platform/parse-env-ms`) must not fall to the catch-all,
      // which would drop the `/src` and fail to resolve.
      "@closedloop-ai/shared-platform": path.resolve(
        import.meta.dirname,
        "../../packages/shared-platform/src"
      ),
      "@repo/shared-platform": path.resolve(
        import.meta.dirname,
        "../../packages/shared-platform/src"
      ),
      "@repo/http-service": path.resolve(
        import.meta.dirname,
        "../../packages/http-service/src"
      ),
      "@repo/realtime-contract": path.resolve(
        import.meta.dirname,
        "../../packages/realtime-contract/src"
      ),
      "@repo/realtime-server": path.resolve(
        import.meta.dirname,
        "../../packages/realtime-server/src"
      ),
      "@repo/document-schema": path.resolve(
        import.meta.dirname,
        "../../packages/document-schema/src"
      ),
      "@repo": path.resolve(import.meta.dirname, "../../packages"),
      "@closedloop-ai/telemetry-contract/sync": path.resolve(
        import.meta.dirname,
        "../../packages/telemetry-contract/sync.ts"
      ),
      "@closedloop-ai/telemetry-contract": path.resolve(
        import.meta.dirname,
        "../../packages/telemetry-contract/src"
      ),
      "server-only": path.resolve(
        import.meta.dirname,
        "./__tests__/utils/server-only-mock.ts"
      ),
    },
  },
});
