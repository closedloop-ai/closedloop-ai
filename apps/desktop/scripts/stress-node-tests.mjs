#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DESKTOP_TEST_STRICT_ENV,
  hermeticGitEnv,
} from "./hermetic-git-env.mjs";
import { censusTestFiles } from "./node-test-census.mjs";
import {
  positiveIntEnv,
  StressLane,
  stressFiles,
  stressLane,
} from "./stress-node-tests-lib.mjs";

const desktopDir = dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);

const testFiles = stressFiles(process.env.STRESS_FILE);
const iterations = positiveIntEnv("STRESS_ITERS", 50);
const testTimeoutMs = positiveIntEnv("STRESS_TEST_TIMEOUT_MS", 60_000);
const iterationTimeoutMs = positiveIntEnv("STRESS_TIMEOUT_MS", 180_000);

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

const census = censusTestFiles();
const vitestFiles = testFiles.filter(
  (file) => stressLane(file, census) === StressLane.Vitest
);
const legacyFiles = testFiles.filter((file) => !vitestFiles.includes(file));
const invocations = [];
if (vitestFiles.length > 0) {
  invocations.push([
    "exec",
    "vitest",
    "run",
    "--config",
    "vitest.node.config.ts",
    `--testTimeout=${testTimeoutMs}`,
    ...vitestFiles,
  ]);
}
if (legacyFiles.length > 0) {
  invocations.push([
    "exec",
    "tsx",
    "--test",
    `--test-timeout=${testTimeoutMs}`,
    ...legacyFiles,
  ]);
}

console.log(
  `[stress-node-tests] running ${testFiles.join(", ")} x${iterations} (${StressLane.Vitest}: ${vitestFiles.length}, ${StressLane.NodeTest}: ${legacyFiles.length}; cwd=${desktopDir}, test-timeout=${testTimeoutMs}ms, iter-timeout=${iterationTimeoutMs}ms)`
);

const startedAt = process.hrtime.bigint();

for (let iteration = 1; iteration <= iterations; iteration += 1) {
  for (const runnerArgs of invocations) {
    const result = spawnSync(pnpm, runnerArgs, {
      cwd: desktopDir,
      encoding: "utf8",
      timeout: iterationTimeoutMs,
      env: { ...hermeticGitEnv(), ...DESKTOP_TEST_STRICT_ENV },
    });

    if (result.error && result.error.code === "ETIMEDOUT") {
      console.error(
        `[stress-node-tests] FAILED on iteration ${iteration}/${iterations} (timed out after ${iterationTimeoutMs}ms — a hung test)`
      );
      process.stdout.write(result.stdout ?? "");
      process.stderr.write(result.stderr ?? "");
      process.exit(1);
    }

    if (result.error) {
      console.error(
        `[stress-node-tests] iteration ${iteration}: failed to launch test runner`
      );
      console.error(result.error);
      process.exit(1);
    }

    const failed = result.signal != null || (result.status ?? 1) !== 0;
    if (failed) {
      const reason = result.signal
        ? `signal ${result.signal}`
        : `exit ${result.status}`;
      console.error(
        `[stress-node-tests] FAILED on iteration ${iteration}/${iterations} (${reason})`
      );
      process.stdout.write(result.stdout ?? "");
      process.stderr.write(result.stderr ?? "");
      process.exit(1);
    }
  }

  console.log(`[stress-node-tests] iteration ${iteration}/${iterations} ok`);
}

const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
console.log(
  `[stress-node-tests] ${iterations}/${iterations} iterations passed in ${Math.round(
    elapsedMs
  )}ms`
);
