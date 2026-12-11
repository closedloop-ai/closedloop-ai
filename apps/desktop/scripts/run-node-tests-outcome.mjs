// @ts-check
import { appendFileSync } from "node:fs";

/**
 * @typedef {"timed_out" | "launch_failed" | "signaled" | "completed"} RunnerOutcomeKind
 */

/**
 * @typedef {object} RunnerOutcome
 * @property {RunnerOutcomeKind} kind
 * @property {string[]} messages Lines to print to stderr, in order. Empty for `completed`.
 * @property {number} exitCode
 * @property {string} summaryLine One line of headroom telemetry, emitted on EVERY
 *   run regardless of kind (ISS-5256). This is the observability that was missing:
 *   the cap's margin was only ever visible from a run that had already died.
 * @property {string[]} annotations GitHub Actions workflow-command lines. Populated
 *   only when the run crossed `DRIFT_WARN_PERCENT`, so a healthy suite stays quiet
 *   and the annotation keeps meaning something.
 */

export const RunnerOutcomeKind = /** @type {const} */ ({
  TimedOut: "timed_out",
  LaunchFailed: "launch_failed",
  Signaled: "signaled",
  Completed: "completed",
});

export const DRIFT_WARN_PERCENT = 75;

export const DEFAULT_RUNNER_TIMEOUT_MS = 15 * 60_000;

const TIMEOUT_ERROR_CODE = "ETIMEDOUT";
const MS_PER_SECOND = 1000;
const PERCENT = 100;

/**
 * @param {object} input
 * @param {{ code?: string, message?: string } | undefined} input.error `spawnSync` result.error
 * @param {string | null | undefined} input.signal `spawnSync` result.signal
 * @param {number | null | undefined} input.status `spawnSync` result.status
 * @param {number} input.elapsedMs Wall clock spent in the child
 * @param {number} input.runnerTimeoutMs The configured cap
 * @returns {RunnerOutcome}
 */
export function classifyRunnerOutcome({
  error,
  signal,
  status,
  elapsedMs,
  runnerTimeoutMs,
}) {
  const timedOut =
    error?.code === TIMEOUT_ERROR_CODE ||
    (Boolean(signal) && elapsedMs >= runnerTimeoutMs);
  const headroom = describeHeadroom(elapsedMs, runnerTimeoutMs);

  if (timedOut) {
    return {
      summaryLine: headroom.summaryLine,
      annotations: [],
      kind: RunnerOutcomeKind.TimedOut,
      messages: [
        `[run-node-tests] test runner exceeded its ${runnerTimeoutMs}ms whole-runner cap ` +
          `(elapsed ${elapsedMs}ms${signal ? `, killed via ${signal}` : ""}) and was killed. ` +
          "This is a WALL-CLOCK cap, not a launch failure and not a broken suite.",
        "[run-node-tests] Every test that reported above is attributable — read those failures " +
          "first. The tests listed as cancelled simply never got to run; they are not failures.",
        "[run-node-tests] Two usual causes: (a) a test LEAKED A HANDLE (an un-cleared " +
          "setInterval/setTimeout, an open socket or watcher — commonly a test that threw before " +
          "its own cleanup line), so the runner never exited; or (b) the run genuinely needed " +
          "more wall clock than the cap allows on this host. Raise it for one run with " +
          "NODE_TEST_RUNNER_TIMEOUT_MS to tell (a) from (b).",
      ],
      exitCode: 1,
    };
  }

  if (error) {
    return {
      ...headroom,
      kind: RunnerOutcomeKind.LaunchFailed,
      messages: [
        "[run-node-tests] failed to launch test runner",
        error.message ?? String(error),
      ],
      exitCode: 1,
    };
  }

  if (signal) {
    return {
      ...headroom,
      kind: RunnerOutcomeKind.Signaled,
      messages: [`[run-node-tests] test runner exited via ${signal}`],
      exitCode: 1,
    };
  }

  return {
    ...headroom,
    kind: RunnerOutcomeKind.Completed,
    messages: [],
    exitCode: status ?? 1,
  };
}

/**
 * Put one headroom line on the GitHub Actions run summary page, so a green
 * release's `test:node` elapsed-vs-cap is readable without opening the job log.
 *
 * Lives here, beside the line it writes, so the write is reachable from a test:
 * the entrypoint is a top-level script that runs the whole suite on import, and
 * an untested `appendFileSync` in it could be deleted without anything going red.
 *
 * Best-effort by contract. A summary-file failure must never reach the caller —
 * this runner's exit code is the merge-queue and Desktop-release verdict, and it
 * belongs to the tests, not to telemetry.
 *
 * @param {string} line
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {void}
 */
export function appendStepSummary(line, env = process.env) {
  const summaryPath = env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) {
    return;
  }
  try {
    appendFileSync(summaryPath, `${line}\n`);
  } catch {}
}

/**
 * Describe how much of the whole-runner cap this run consumed (ISS-5256).
 *
 * Private on purpose: the decision belongs to `classifyRunnerOutcome`, which is
 * the only production caller, so a test that drives the threshold drives the
 * real entry point rather than a helper the runner could stop calling.
 *
 * @param {number} elapsedMs
 * @param {number} runnerTimeoutMs
 * @returns {{ summaryLine: string, annotations: string[] }}
 */
function describeHeadroom(elapsedMs, runnerTimeoutMs) {
  const usedFraction = elapsedMs / runnerTimeoutMs;
  const elapsedSeconds = (elapsedMs / MS_PER_SECOND).toFixed(1);
  const capSeconds = (runnerTimeoutMs / MS_PER_SECOND).toFixed(1);
  const usedPercent = Math.floor(usedFraction * PERCENT);
  const summaryLine =
    `[run-node-tests] test:node used ${elapsedSeconds}s of its ${capSeconds}s ` +
    `whole-runner cap (${usedPercent}%).`;

  if (usedPercent <= DRIFT_WARN_PERCENT) {
    return { summaryLine, annotations: [] };
  }

  return {
    summaryLine,
    annotations: [
      "::warning title=desktop test:node is approaching its whole-runner cap::" +
        `test:node used ${elapsedSeconds}s of its ${capSeconds}s cap ` +
        `(${usedPercent}%), past the ${DRIFT_WARN_PERCENT}% drift threshold. ` +
        "The cap KILLS the run, so a lane that reaches it goes red — on a PR and " +
        "on the Desktop release. Shorten the suite (start with its slowest files) " +
        "or re-derive the cap from current per-lane runtime; do not raise it " +
        "reflexively.",
    ],
  };
}
