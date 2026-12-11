import {
  pinnedReporters,
  resolveLaneWorkers,
  shardFromEnv,
} from "@repo/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    reporters: pinnedReporters(),
    clearMocks: false,
    maxWorkers: resolveLaneWorkers(),
    ...shardFromEnv(),
    include: ["src/**/*.test.ts"],
    exclude: ["dist/**", "node_modules/**"],
  },
});
