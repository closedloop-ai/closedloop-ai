#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { withoutTracerPreload } from "@repo/vitest-config/tracer-preload-tokens.mjs";
import {
  DESKTOP_TEST_STRICT_ENV,
  hermeticGitEnv,
} from "./hermetic-git-env.mjs";
import { censusTestFiles } from "./node-test-census.mjs";
import {
  resolveLaneConcurrency,
  resolveTestTimeoutMs,
} from "./node-test-lane-settings.mjs";
import {
  appendStepSummary,
  classifyRunnerOutcome,
  DEFAULT_RUNNER_TIMEOUT_MS,
} from "./run-node-tests-outcome.mjs";
import { parseShardSpec, selectShard } from "./run-node-tests-shard.mjs";

const desktopDir = dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);

const census = censusTestFiles();

const shard = parseShardSpec(process.env.NODE_TEST_SHARD);
const vitestFiles = selectShard(census.vitest, shard);
const legacyFiles = selectShard(census.nodeTest, shard);
const totalFiles = census.vitest.length + census.nodeTest.length;
const selectedFiles = vitestFiles.length + legacyFiles.length;

if (selectedFiles === 0) {
  console.error(
    shard
      ? `[run-node-tests] shard ${shard.index}/${shard.total} selected 0 of ${totalFiles} test files — more shards than files`
      : "[run-node-tests] no test files found"
  );
  process.exit(1);
}

if (shard) {
  console.log(
    `[run-node-tests] shard ${shard.index}/${shard.total}: running ${selectedFiles} of ${totalFiles} test files`
  );
}
console.log(
  `[run-node-tests] ${vitestFiles.length} file(s) on Vitest, ${legacyFiles.length} on node:test (VITEST_INCOMPATIBLE_FILES)`
);

const testConcurrency = resolveLaneConcurrency();
const testTimeoutMs = resolveTestTimeoutMs();

const parsedRunnerTimeout = Number.parseInt(
  process.env.NODE_TEST_RUNNER_TIMEOUT_MS ?? "",
  10
);
const runnerTimeoutMs =
  Number.isInteger(parsedRunnerTimeout) && parsedRunnerTimeout > 0
    ? parsedRunnerTimeout
    : DEFAULT_RUNNER_TIMEOUT_MS;

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const startedAtMs = Date.now();

const childEnv = { ...hermeticGitEnv(), ...DESKTOP_TEST_STRICT_ENV };

/** @type {{ error?: { code?: string, message?: string }, signal?: string | null, status?: number | null }[]} */
const results = [];

if (vitestFiles.length > 0) {
  results.push(
    runLane(
      ["exec", "vitest", "run", "--config", "vitest.node.config.ts"],
      childEnv
    )
  );
}

if (legacyFiles.length > 0) {
  results.push(
    runLane(
      [
        "exec",
        "tsx",
        "--test",
        `--test-timeout=${testTimeoutMs}`,
        "--test-reporter=spec",
        "--test-reporter-destination=stdout",
        `--test-concurrency=${testConcurrency}`,
        ...legacyFiles,
      ],
      withoutTracerPreload(childEnv)
    )
  );
}

const abnormal = results.find((result) => result.error || result.signal);
const failing =
  abnormal ?? results.find((result) => (result.status ?? 1) !== 0);
const outcome = classifyRunnerOutcome({
  error: failing?.error,
  signal: failing?.signal,
  status: failing ? failing.status : 0,
  elapsedMs: Date.now() - startedAtMs,
  runnerTimeoutMs,
});

for (const message of outcome.messages) {
  console.error(message);
}

console.log(outcome.summaryLine);
for (const annotation of outcome.annotations) {
  console.log(annotation);
}
appendStepSummary(outcome.summaryLine);

process.exitCode = outcome.exitCode;

/**
 * Run one lane, bounded by whatever is left of the whole-runner cap.
 *
 * The cap is shared, not per-lane: it exists to bound this SCRIPT's wall clock
 * (see the calibration above), and two lanes each granted the full 900s would
 * silently double it.
 *
 * A lane that cannot start because an EARLIER lane spent the cap returns the
 * SAME shape `spawnSync` produces for a timeout, rather than `null` or a skip.
 * Those files not running is exactly the wall-clock failure the cap describes,
 * and the one thing this must never do is let the second lane silently not run
 * while the script exits 0 on the first lane's success.
 *
 * The FIRST lane is never short-circuited, however much of the cap the clock
 * says is left. With nothing having run yet, an exhausted budget means the cap
 * itself is tiny — `NODE_TEST_RUNNER_TIMEOUT_MS=1`, which is exactly how
 * run-node-tests-headroom.test.ts drives the drift annotation — not that a
 * previous lane consumed it. Reporting that as `timed_out` describes the wrong
 * thing AND suppresses the `::warning::` drift annotation, which that branch
 * deliberately drops as noise on top of a real cap kill. So spawn it and let
 * `spawnSync`'s own timeout say what happened.
 *
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ error?: { code?: string, message?: string }, signal?: string | null, status?: number | null }}
 */
function runLane(args, env) {
  const remainingMs = runnerTimeoutMs - (Date.now() - startedAtMs);
  if (remainingMs <= 0 && results.length > 0) {
    return {
      error: {
        code: "ETIMEDOUT",
        message: `[run-node-tests] whole-runner cap spent before this lane could start (${args[1]})`,
      },
      signal: "SIGTERM",
      status: null,
    };
  }
  return spawnSync(pnpm, args, {
    cwd: desktopDir,
    stdio: "inherit",
    timeout: Math.max(1, remainingMs),
    env,
  });
}
