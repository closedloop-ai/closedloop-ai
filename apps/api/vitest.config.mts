import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  pinnedReporters,
  resolveLaneWorkers,
  shardFromEnv,
} from "@repo/vitest-config";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  test: {
    reporters: pinnedReporters(),
    maxWorkers: resolveLaneWorkers(),
    ...shardFromEnv(),
    environment: "node",
    globals: true,
    mockReset: true,
    setupFiles: [path.resolve(import.meta.dirname, "./__tests__/setup.ts")],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "__tests__/compatibility/**",
      "__tests__/integration/**",
      "**/*.integration.test.ts",
    ],
    cache: {
      dir: "../../node_modules/.vitest",
    },
    pool: "threads",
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
