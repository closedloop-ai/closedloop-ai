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
  plugins: [react()],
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
      "@repo/cost": path.resolve(__dirname, "../cost/src"),
      "@repo/document-schema": path.resolve(
        __dirname,
        "../document-schema/src"
      ),
      "@closedloop-ai/loops-api": path.resolve(__dirname, "../loops-api/src"),
      "@repo/loops-api": path.resolve(__dirname, "../loops-api/src"),
      "@repo/realtime-contract": path.resolve(
        __dirname,
        "../realtime-contract/src"
      ),
      "@closedloop-ai/shared-platform": path.resolve(
        __dirname,
        "../shared-platform/src"
      ),
      "@repo/shared-platform": path.resolve(
        __dirname,
        "../shared-platform/src"
      ),
      "@repo": path.resolve(__dirname, "../"),
      "server-only": path.resolve(
        __dirname,
        "../typescript-config/vitest-server-only-stub.ts"
      ),
    },
  },
});
