import assert from "node:assert/strict";
import { test } from "vitest";
import {
  classifyRunnerOutcome,
  RunnerOutcomeKind,
} from "../scripts/run-node-tests-outcome.mjs";
import { ClaudeCodeOtelEnvVar } from "../src/server/otel/claude-code-env.js";
import {
  omitClaudeCodeOtelEnv,
  stripAmbientClaudeCodeOtelEnv,
} from "./helpers/ambient-otel-env.js";

const OTEL_ENV_KEYS = Object.values(ClaudeCodeOtelEnvVar);
const RUNNER_TIMEOUT_MS = 12 * 60_000;
const WHOLE_RUNNER_CAP_PATTERN = /whole-runner cap/;
const LAUNCH_FAILURE_PATTERN = /failed to launch/;
const CANCELLED_EXPLANATION_PATTERN = /cancelled/;
const LAUNCH_FAILURE_REPORT_PATTERN = /failed to launch test runner/;
const SIGKILL_REPORT_PATTERN = /exited via SIGKILL/;

test("omitClaudeCodeOtelEnv strips every OTel key and keeps the rest", () => {
  const source: NodeJS.ProcessEnv = {
    [ClaudeCodeOtelEnvVar.EnableTelemetry]: "1",
    [ClaudeCodeOtelEnvVar.MetricsExporter]: "otlp",
    [ClaudeCodeOtelEnvVar.LogsExporter]: "otlp",
    [ClaudeCodeOtelEnvVar.OtlpProtocol]: "http/protobuf",
    [ClaudeCodeOtelEnvVar.OtlpEndpoint]: "http://127.0.0.1:4318",
    PATH: "/usr/bin",
  };

  const cleaned = omitClaudeCodeOtelEnv(source);

  for (const key of OTEL_ENV_KEYS) {
    assert.equal(Object.hasOwn(cleaned, key), false, `${key} must be removed`);
  }
  assert.equal(cleaned.PATH, "/usr/bin");
  assert.equal(source[ClaudeCodeOtelEnvVar.EnableTelemetry], "1");
});

test("stripAmbientClaudeCodeOtelEnv removes a set var and restores its value", () => {
  const key = ClaudeCodeOtelEnvVar.EnableTelemetry;
  const preexisting = process.env[key];
  try {
    process.env[key] = "1";

    const restore = stripAmbientClaudeCodeOtelEnv();
    assert.equal(
      process.env[key],
      undefined,
      "the var must be gone, not blank"
    );
    assert.equal(Object.hasOwn(process.env, key), false);

    restore();
    assert.equal(process.env[key], "1", "the exact prior value must come back");
  } finally {
    restoreEnvVar(key, preexisting);
  }
});

test("stripAmbientClaudeCodeOtelEnv restores an originally-unset var as ABSENT", () => {
  const key = ClaudeCodeOtelEnvVar.OtlpEndpoint;
  const preexisting = process.env[key];
  try {
    Reflect.deleteProperty(process.env, key);

    const restore = stripAmbientClaudeCodeOtelEnv();
    restore();

    assert.equal(Object.hasOwn(process.env, key), false);
    assert.notEqual(process.env[key], "undefined");
  } finally {
    restoreEnvVar(key, preexisting);
  }
});

test("a whole-runner timeout is reported as a timeout, not a launch failure", () => {
  const outcome = classifyRunnerOutcome({
    error: { code: "ETIMEDOUT", message: "spawnSync pnpm ETIMEDOUT" },
    signal: "SIGTERM",
    status: null,
    elapsedMs: RUNNER_TIMEOUT_MS,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.equal(outcome.kind, RunnerOutcomeKind.TimedOut);
  assert.equal(outcome.exitCode, 1);
  const report = outcome.messages.join("\n");
  assert.match(report, WHOLE_RUNNER_CAP_PATTERN);
  assert.doesNotMatch(
    report,
    LAUNCH_FAILURE_PATTERN,
    "a timeout must never be described as a launch failure"
  );
  assert.match(
    report,
    CANCELLED_EXPLANATION_PATTERN,
    "the report must say what the cancelled tail means"
  );
});

test("a SIGTERM at the cap is a timeout even without an ETIMEDOUT error", () => {
  const outcome = classifyRunnerOutcome({
    error: undefined,
    signal: "SIGTERM",
    status: null,
    elapsedMs: RUNNER_TIMEOUT_MS + 5,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.equal(outcome.kind, RunnerOutcomeKind.TimedOut);
});

test("a genuine launch failure is still reported as a launch failure", () => {
  const outcome = classifyRunnerOutcome({
    error: { code: "ENOENT", message: "spawnSync pnpm ENOENT" },
    signal: null,
    status: null,
    elapsedMs: 12,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.equal(outcome.kind, RunnerOutcomeKind.LaunchFailed);
  assert.match(outcome.messages.join("\n"), LAUNCH_FAILURE_REPORT_PATTERN);
  assert.equal(outcome.exitCode, 1);
});

test("an early signal that is not the cap is reported as a signal", () => {
  const outcome = classifyRunnerOutcome({
    error: undefined,
    signal: "SIGKILL",
    status: null,
    elapsedMs: 1000,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.equal(outcome.kind, RunnerOutcomeKind.Signaled);
  assert.match(outcome.messages.join("\n"), SIGKILL_REPORT_PATTERN);
});

test("a clean run forwards the child's exit status and prints nothing", () => {
  const passing = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 0,
    elapsedMs: 1000,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });
  assert.equal(passing.kind, RunnerOutcomeKind.Completed);
  assert.equal(passing.exitCode, 0);
  assert.deepEqual(passing.messages, []);

  const failing = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 1,
    elapsedMs: 1000,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });
  assert.equal(failing.exitCode, 1);
});

function restoreEnvVar(key: string, priorValue: string | undefined): void {
  if (priorValue === undefined) {
    Reflect.deleteProperty(process.env, key);
    return;
  }
  process.env[key] = priorValue;
}
