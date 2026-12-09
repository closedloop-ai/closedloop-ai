import path from "node:path";
import { fileURLToPath } from "node:url";
import { pinnedReporters } from "@repo/vitest-config";
import { defineConfig } from "vitest/config";
import { SEED_DB_TEST_TIMEOUT_MS } from "./scripts/seed/__tests__/timeouts";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  test: {
    reporters: pinnedReporters(),
    globals: true,
    environment: "node",
    include: [
      "scripts/seed/__tests__/integration/**/*.test.ts",
      "__tests__/integration/**/*.test.ts",
    ],
    testTimeout: SEED_DB_TEST_TIMEOUT_MS,
    hookTimeout: SEED_DB_TEST_TIMEOUT_MS,
    setupFiles: ["@repo/vitest-config/vitest-setup-strip-tracer.ts"],
  },
  resolve: {
    alias: {
      "server-only": path.resolve(
        __dirname,
        "../typescript-config/vitest-server-only-stub.ts"
      ),
    },
  },
});
