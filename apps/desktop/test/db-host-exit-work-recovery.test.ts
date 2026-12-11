import assert from "node:assert/strict";
import { test } from "vitest";
import {
  DB_HOST_EXIT_MAX_ATTEMPTS,
  redriveOnDbHostExit,
} from "../src/main/database/db-host/db-host-exit-redrive.js";
import {
  DbHostExitError,
  findDbHostExitError,
  isRecoverableDbHostExitError,
} from "../src/shared/db-host-exit-error.js";
import { DbHostShutdownError } from "../src/shared/db-host-shutdown-error.js";
import { startDbHostExitHarness } from "./helpers/db-host-exit-harness.js";

const CLEAN_EXIT_CODE = 0;
const QUERY_FAILURE_RE = /no such column/;
const CRASH_SIGNAL_EXIT_CODE = 5;

test("an in-flight op abandoned by a clean host exit rejects with a classifiable, recoverable error", async () => {
  const harness = await startDbHostExitHarness();
  const inFlight = harness.client.invoke("dashboard.getInsights", []);
  await harness.settle();

  harness.currentChild().exit(CLEAN_EXIT_CODE);

  const error = await inFlight.then(
    () => null,
    (rejection: unknown) => rejection
  );
  assert.ok(
    error instanceof DbHostExitError,
    "the abandoned op must reject with the typed exit error, not a bare Error"
  );
  assert.equal(error.message, "db-host exited (code: 0)");
  assert.equal(error.exitCode, CLEAN_EXIT_CODE);
  assert.equal(
    error.restartScheduled,
    true,
    "the supervisor armed a replacement fork, so the error must say so"
  );
  assert.equal(isRecoverableDbHostExitError(error), true);
});

test("a clean host exit produces no unhandled rejection", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  try {
    const harness = await startDbHostExitHarness();
    const reads = [
      harness.client.invoke("dashboard.getInsights", ["delivery"]),
      harness.client.invoke("dashboard.getInsights", ["utilization"]),
      harness.client.invoke("dashboard.getInsights", ["agents"]),
    ].map((read) => read.catch(() => undefined));
    await harness.settle();
    harness.currentChild().exit(CLEAN_EXIT_CODE);
    harness.runRestartBackoff();
    await harness.settle();
    harness.currentChild().ready();
    harness.currentChild().exit(CLEAN_EXIT_CODE);
    await Promise.all(reads);
    await harness.settle();
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
  assert.deepEqual(
    unhandled,
    [],
    "both live captures ended in [unhandled-rejection]; a host exit must produce none"
  );
});

test("recovery is real: a call issued after the exit succeeds against the replacement child", async () => {
  const harness = await startDbHostExitHarness();
  const abandoned = harness.client.invoke("sessions.count", []);
  await harness.settle();
  harness.currentChild().exit(CLEAN_EXIT_CODE);
  await assert.rejects(abandoned);
  await harness.settle();

  const afterExit = harness.client.invoke("sessions.count", []);
  harness.runRestartBackoff();
  await harness.settle();
  harness.currentChild().ready();
  await harness.settle();
  harness.currentChild().resolveLastInvoke(7);

  assert.equal(await afterExit, 7);
  assert.equal(
    harness.children.length,
    2,
    "exactly one replacement child should have been forked"
  );
});

test("a re-driven read is replayed against the replacement child and succeeds", async () => {
  const harness = await startDbHostExitHarness();
  let attempts = 0;
  const read = redriveOnDbHostExit(
    () => {
      attempts++;
      return harness.client.invoke("dashboard.getInsights", ["delivery"]);
    },
    { label: "db ipc read" }
  );
  await harness.settle();
  harness.currentChild().exit(CLEAN_EXIT_CODE);
  await harness.settle();

  harness.runRestartBackoff();
  await harness.settle();
  harness.currentChild().ready();
  await harness.settle();
  harness.currentChild().resolveLastInvoke({ ok: true });

  assert.deepEqual(await read, { ok: true });
  assert.equal(attempts, 2, "one original attempt plus exactly one re-drive");
  assert.deepEqual(
    harness.currentChild().invokedOps(),
    ["dashboard.getInsights"],
    "the re-drive must reach the REPLACEMENT child, not the dead one"
  );
});

test("the re-drive is bounded by attempt count and rethrows once exhausted", async () => {
  let attempts = 0;
  const exit = new DbHostExitError(
    CLEAN_EXIT_CODE,
    true,
    "db-host exited (code: 0)"
  );
  const logs: string[] = [];
  await assert.rejects(
    redriveOnDbHostExit(
      () => {
        attempts++;
        return Promise.reject(exit);
      },
      { label: "insights", log: (message) => logs.push(message) }
    ),
    (error: unknown) => error === exit
  );
  assert.equal(
    attempts,
    DB_HOST_EXIT_MAX_ATTEMPTS,
    "a host that keeps dying must not be retried without bound"
  );
  assert.equal(logs.length, DB_HOST_EXIT_MAX_ATTEMPTS - 1);
});

test("an exit with no replacement coming is not re-driven at all", async () => {
  let attempts = 0;
  const wedged = new DbHostExitError(
    CLEAN_EXIT_CODE,
    false,
    "db-host exited (code: 0)"
  );
  await assert.rejects(
    redriveOnDbHostExit(
      () => {
        attempts++;
        return Promise.reject(wedged);
      },
      { label: "insights" }
    ),
    (error: unknown) => error === wedged
  );
  assert.equal(
    attempts,
    1,
    "re-driving against a host nobody is restarting is a storm, not a recovery"
  );
});

test("a genuine query failure is never re-driven", async () => {
  let attempts = 0;
  await assert.rejects(
    redriveOnDbHostExit(
      () => {
        attempts++;
        return Promise.reject(new Error("no such column: nope"));
      },
      { label: "insights" }
    ),
    QUERY_FAILURE_RE
  );
  assert.equal(attempts, 1);
});

test("an exit inside the intentional-teardown window stays a shutdown, not a fault", async () => {
  const harness = await startDbHostExitHarness();
  const inFlight = harness.client.invoke("sessions.count", []);
  await harness.settle();

  harness.client.beginClosing();
  harness.currentChild().exit(CLEAN_EXIT_CODE);

  const error = await inFlight.then(
    () => null,
    (rejection: unknown) => rejection
  );
  assert.ok(
    error instanceof DbHostShutdownError,
    "a quit must not be reported as a crash"
  );
  assert.equal(
    findDbHostExitError(error),
    null,
    "and it must not be re-drivable — there is no host to re-drive against"
  );
  assert.equal(
    harness.children.length,
    1,
    "no replacement may be forked mid-shutdown"
  );
});

test("a wrapped rethrow keeps the exit classifiable through its cause", () => {
  const exit = new DbHostExitError(
    CLEAN_EXIT_CODE,
    true,
    "db-host exited (code: 0)"
  );
  const sanitized = new Error("LOCAL_BRANCHES_SOURCE_TRANSIENT", {
    cause: exit,
  });
  assert.equal(findDbHostExitError(sanitized), exit);
  assert.equal(isRecoverableDbHostExitError(sanitized), true);
  assert.equal(
    isRecoverableDbHostExitError(new Error("LOCAL_BRANCHES_SOURCE_TRANSIENT")),
    false,
    "a boundary that DISCARDS the cause must not be mistaken for one that keeps it"
  );
});

const OVER_DEPTH_CAUSE_LINKS = 5;

test("the cause walk is bounded: an exit buried deeper than the limit is not classified", () => {
  const exit = new DbHostExitError(
    CLEAN_EXIT_CODE,
    true,
    "db-host exited (code: 0)"
  );
  let wrapped: Error = exit;
  for (let link = 0; link < OVER_DEPTH_CAUSE_LINKS; link++) {
    wrapped = new Error(`wrapper ${link}`, { cause: wrapped });
  }
  assert.equal(
    findDbHostExitError(wrapped),
    null,
    "the bound must fail CLOSED — an unbounded walk over a caller-supplied cause chain is the thing it exists to prevent"
  );
  assert.equal(isRecoverableDbHostExitError(wrapped), false);
});

test("a CYCLIC cause chain terminates instead of spinning", () => {
  const outer = new Error("outer");
  const inner = new Error("inner", { cause: outer });
  outer.cause = inner;
  assert.equal(findDbHostExitError(outer), null);
});

test("a CRASH-code exit inside the shutdown window is never re-driven", async () => {
  const harness = await startDbHostExitHarness();
  const inFlight = harness.client.invoke("sessions.count", []);
  await harness.settle();

  harness.client.beginClosing();
  harness.currentChild().exit(CRASH_SIGNAL_EXIT_CODE);

  const error = await inFlight.then(
    () => null,
    (rejection: unknown) => rejection
  );
  assert.equal(isRecoverableDbHostExitError(error), false);
  assert.equal(findDbHostExitError(error), null);
  assert.equal(harness.children.length, 1);
});
