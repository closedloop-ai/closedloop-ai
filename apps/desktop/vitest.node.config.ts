import { pinnedReporters } from "@repo/vitest-config";
import { defineConfig } from "vitest/config";
import { censusTestFiles } from "./scripts/node-test-census.mjs";
import {
  resolveLaneConcurrency,
  resolveNodeCoverageEnabled,
  resolveTestTimeoutMs,
} from "./scripts/node-test-lane-settings.mjs";
import {
  parseShardSpec,
  selectShard,
} from "./scripts/run-node-tests-shard.mjs";

export function nodeLaneInclude(shardSpec = process.env.NODE_TEST_SHARD) {
  return selectShard(censusTestFiles().vitest, parseShardSpec(shardSpec));
}

const perTestTimeoutMs = resolveTestTimeoutMs();

export default defineConfig({
  test: {
    reporters: pinnedReporters(),
    environment: "node",
    include: nodeLaneInclude(),
    pool: "forks",
    isolate: true,
    maxWorkers: resolveLaneConcurrency(),
    testTimeout: perTestTimeoutMs,
    hookTimeout: perTestTimeoutMs,
    coverage: {
      enabled: resolveNodeCoverageEnabled(),
      provider: "v8",
      reporter: ["json"],
      reportsDirectory: "coverage/node-vitest",
      reportOnFailure: true,
    },
    setupFiles: ["@repo/vitest-config/vitest-setup-strip-tracer.ts"],
  },
});
