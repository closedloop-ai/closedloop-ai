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
    include: ["src/**/*.test.ts"],
    exclude: ["dist/**", "node_modules/**", "src/**/*.integration.test.ts"],
  },
});
