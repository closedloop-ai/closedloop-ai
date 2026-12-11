import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import {
  appendStepSummary,
  classifyRunnerOutcome,
  DEFAULT_RUNNER_TIMEOUT_MS,
  DRIFT_WARN_PERCENT,
  RunnerOutcomeKind,
} from "../scripts/run-node-tests-outcome.mjs";

const RUNNER_TIMEOUT_MS = DEFAULT_RUNNER_TIMEOUT_MS;
const DRIFT_WARNING_PATTERN =
  /^::warning title=desktop test:node is approaching its whole-runner cap::/;
const HEADROOM_LINE_PATTERN =
  /\[run-node-tests] test:node used [\d.]+s of its [\d.]+s whole-runner cap \(\d+%\)\./;
const OVERRIDE_HINT_PATTERN = /NODE_TEST_RUNNER_TIMEOUT_MS/;
const WHOLE_RUNNER_CAP_PATTERN = /whole-runner cap/;
const HEALTHY_ELAPSED_PATTERN = /507\.0s of its 900\.0s/;
const HEALTHY_PERCENT_PATTERN = /\(56%\)/;
const DRIFTED_ELAPSED_PATTERN = /810\.0s of its 900\.0s cap \(90%\)/;
const DRIFT_THRESHOLD_PATTERN = /past the 75% drift threshold\./;
const NO_REFLEXIVE_RAISE_PATTERN = /do not raise it reflexively/;
const CAP_FULLY_CONSUMED_PATTERN = /\(100%\)/;
const AT_THRESHOLD_PERCENT_PATTERN = /\(75%\)/;
const FIRST_WARNING_PERCENT_PATTERN = /\(76%\)/;
const PRODUCTION_CAP_PATTERN = /of its 900\.0s whole-runner cap/;
const DRIFT_WARNING_ANYWHERE_PATTERN =
  /::warning title=desktop test:node is approaching its whole-runner cap::/;
const PERCENT = 100;

const LAST_SILENT_MS =
  Math.ceil((RUNNER_TIMEOUT_MS * (DRIFT_WARN_PERCENT + 1)) / PERCENT) - 1;
const FIRST_WARNING_MS = Math.ceil(
  (RUNNER_TIMEOUT_MS * (DRIFT_WARN_PERCENT + 1)) / PERCENT
);

test("a healthy run reports its headroom and raises no annotation", () => {
  const outcome = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 0,
    elapsedMs: 507_000,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.equal(outcome.kind, RunnerOutcomeKind.Completed);
  assert.equal(outcome.exitCode, 0);
  assert.match(outcome.summaryLine, HEADROOM_LINE_PATTERN);
  assert.match(outcome.summaryLine, HEALTHY_ELAPSED_PATTERN);
  assert.match(outcome.summaryLine, HEALTHY_PERCENT_PATTERN);
  assert.deepEqual(
    outcome.annotations,
    [],
    "a run with real headroom must stay quiet, or the annotation stops meaning anything"
  );
});

test("crossing the drift threshold raises exactly one warning annotation", () => {
  const outcome = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 0,
    elapsedMs: FIRST_WARNING_MS,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.equal(outcome.annotations.length, 1);
  assert.match(outcome.annotations[0] ?? "", DRIFT_WARNING_PATTERN);
});

test("a run at the threshold does not warn", () => {
  const outcome = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 0,
    elapsedMs: LAST_SILENT_MS,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.deepEqual(outcome.annotations, []);
});

test("the printed percentage never contradicts the warn decision at the boundary", () => {
  const lastSilent = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 0,
    elapsedMs: LAST_SILENT_MS,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });
  assert.match(lastSilent.summaryLine, AT_THRESHOLD_PERCENT_PATTERN);
  assert.deepEqual(lastSilent.annotations, []);

  const firstWarning = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 0,
    elapsedMs: FIRST_WARNING_MS,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });
  assert.match(firstWarning.summaryLine, FIRST_WARNING_PERCENT_PATTERN);
  assert.equal(firstWarning.annotations.length, 1);
  assert.match(
    firstWarning.annotations[0] ?? "",
    FIRST_WARNING_PERCENT_PATTERN
  );
  assert.match(firstWarning.annotations[0] ?? "", DRIFT_THRESHOLD_PATTERN);
});

test("the threshold sits above real runtime and below a genuinely drifted suite", () => {
  const aboveEveryMeasuredRun = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 0,
    elapsedMs: 671_300,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });
  assert.deepEqual(
    aboveEveryMeasuredRun.annotations,
    [],
    "the threshold must not fire on runtime the suite already has, or it is noise from day one"
  );

  const drifted = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 0,
    elapsedMs: 700_000,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });
  assert.equal(
    drifted.annotations.length,
    1,
    "real drift must be reported while the cap is still ~200s away"
  );
});

test("the drift warning names the cap and refuses to recommend raising it", () => {
  const outcome = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 0,
    elapsedMs: 810_000,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  const annotation = outcome.annotations[0] ?? "";
  assert.match(annotation, DRIFTED_ELAPSED_PATTERN);
  assert.match(annotation, DRIFT_THRESHOLD_PATTERN);
  assert.match(annotation, NO_REFLEXIVE_RAISE_PATTERN);
});

test("a failing run still reports headroom and keeps its exit code", () => {
  const outcome = classifyRunnerOutcome({
    error: undefined,
    signal: null,
    status: 1,
    elapsedMs: FIRST_WARNING_MS,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.equal(outcome.exitCode, 1);
  assert.match(outcome.summaryLine, HEADROOM_LINE_PATTERN);
  assert.equal(outcome.annotations.length, 1);
});

test("an early signal still reports headroom", () => {
  const outcome = classifyRunnerOutcome({
    error: undefined,
    signal: "SIGKILL",
    status: null,
    elapsedMs: 1000,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.equal(outcome.kind, RunnerOutcomeKind.Signaled);
  assert.match(outcome.summaryLine, HEADROOM_LINE_PATTERN);
  assert.deepEqual(outcome.annotations, []);
});

test("a launch failure still reports headroom", () => {
  const outcome = classifyRunnerOutcome({
    error: { code: "ENOENT", message: "spawnSync pnpm ENOENT" },
    signal: null,
    status: null,
    elapsedMs: 12,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.equal(outcome.kind, RunnerOutcomeKind.LaunchFailed);
  assert.match(outcome.summaryLine, HEADROOM_LINE_PATTERN);
  assert.deepEqual(outcome.annotations, []);
});

test("the step-summary row is appended, not overwritten, when GitHub names a file", () => {
  const dir = mkdtempSync(join(tmpdir(), "run-node-tests-summary-"));
  try {
    const summaryPath = join(dir, "summary.md");
    const env: NodeJS.ProcessEnv = { GITHUB_STEP_SUMMARY: summaryPath };

    appendStepSummary("first run", env);
    appendStepSummary("second run", env);

    assert.equal(readFileSync(summaryPath, "utf8"), "first run\nsecond run\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a summary-file failure is swallowed rather than failing the suite", () => {
  const dir = mkdtempSync(join(tmpdir(), "run-node-tests-summary-"));
  try {
    assert.doesNotThrow(() =>
      appendStepSummary("dropped", { GITHUB_STEP_SUMMARY: dir })
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no summary file is written when GitHub did not name one", () => {
  assert.doesNotThrow(() => appendStepSummary("local run", {}));
});

test("a timeout reports 100% headroom used and adds no redundant warning", () => {
  const outcome = classifyRunnerOutcome({
    error: { code: "ETIMEDOUT", message: "spawnSync pnpm ETIMEDOUT" },
    signal: "SIGTERM",
    status: null,
    elapsedMs: RUNNER_TIMEOUT_MS + 301,
    runnerTimeoutMs: RUNNER_TIMEOUT_MS,
  });

  assert.equal(outcome.kind, RunnerOutcomeKind.TimedOut);
  assert.match(outcome.summaryLine, CAP_FULLY_CONSUMED_PATTERN);
  assert.deepEqual(
    outcome.annotations,
    [],
    "'you are near the cap' on top of 'you hit the cap' is noise"
  );
  const report = outcome.messages.join("\n");
  assert.match(report, WHOLE_RUNNER_CAP_PATTERN);
  assert.match(report, OVERRIDE_HINT_PATTERN);
});

test("the runner itself emits the headroom line and the step-summary row", {
  timeout: 60_000,
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "run-node-tests-e2e-"));
  try {
    const summaryPath = join(dir, "summary.md");
    const runnerPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "scripts",
      "run-node-tests.mjs"
    );

    const result = spawnSync(process.execPath, [runnerPath], {
      encoding: "utf8",
      timeout: 30_000,
      killSignal: "SIGKILL",
      env: {
        ...runnerEnvWithoutOverride(),
        GITHUB_STEP_SUMMARY: summaryPath,
        PATH: dir,
      },
    });

    assert.equal(
      result.error,
      undefined,
      `runner did not exit on its own: ${result.error?.message ?? ""}`
    );
    assert.match(
      result.stdout,
      HEADROOM_LINE_PATTERN,
      "the runner must print its elapsed-vs-cap line on stdout"
    );
    assert.match(
      readFileSync(summaryPath, "utf8"),
      HEADROOM_LINE_PATTERN,
      "the runner must append the same line to $GITHUB_STEP_SUMMARY"
    );
    assert.match(
      result.stdout,
      PRODUCTION_CAP_PATTERN,
      "the runner must run on DEFAULT_RUNNER_TIMEOUT_MS when nothing overrides it"
    );
    assert.notEqual(result.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the runner itself emits the drift annotation once it crosses the threshold", {
  timeout: 60_000,
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "run-node-tests-warn-"));
  try {
    const runnerPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "scripts",
      "run-node-tests.mjs"
    );

    const result = spawnSync(process.execPath, [runnerPath], {
      encoding: "utf8",
      timeout: 30_000,
      killSignal: "SIGKILL",
      env: {
        ...runnerEnvWithoutOverride(),
        NODE_TEST_RUNNER_TIMEOUT_MS: "1",
        PATH: dir,
      },
    });

    assert.equal(
      result.error,
      undefined,
      `runner did not exit on its own: ${result.error?.message ?? ""}`
    );
    assert.match(
      result.stdout,
      DRIFT_WARNING_ANYWHERE_PATTERN,
      "the runner must print the ::warning:: annotation, not just compute it"
    );
    assert.notEqual(result.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function runnerEnvWithoutOverride(): NodeJS.ProcessEnv {
  const { NODE_TEST_RUNNER_TIMEOUT_MS: _ignored, ...rest } = process.env;
  return rest;
}
