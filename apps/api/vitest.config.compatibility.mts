import path from "node:path";
import { unhandledErrorReporter } from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  test: {
    environment: "node",
    globals: true,
    setupFiles: [path.resolve(import.meta.dirname, "./__tests__/setup.ts")],
    include: [
      "__tests__/compatibility/**/*.test.ts",
      "__tests__/health.test.ts",
    ],
    testTimeout: 15_000,
    reporters: ["default", "json", unhandledErrorReporter],
    outputFile: {
      json: "compatibility-results.json",
    },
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
