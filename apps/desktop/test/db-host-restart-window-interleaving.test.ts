import assert from "node:assert/strict";
import { test } from "vitest";
import {
  type DbHostExitHarness,
  drainMicrotasks,
  startDbHostExitHarness,
} from "./helpers/db-host-exit-harness.js";

const EXITED_CODE_1_RE = /db-host exited \(code: 1\)/;
const CRASH_EXIT_CODE = 1;
const REPLACEMENT_EXIT_CODE = 0;
const RESTART_RETRY_PREFIX = "db-host restart failed";

type RestartWindowDrive = {
  readonly inFlightRejection: unknown;
  readonly forkedChildren: number;
};

async function collectEscapedRejections<T>(
  body: () => Promise<T>
): Promise<{ escaped: unknown[]; value: T }> {
  const escaped: unknown[] = [];
  const collect = (reason: unknown): void => {
    escaped.push(reason);
  };
  const priorListeners = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", collect);
  let value: T;
  try {
    value = await body();
    await drainMicrotasks();
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.removeListener("unhandledRejection", collect);
    for (const listener of priorListeners) {
      process.on(
        "unhandledRejection",
        listener as (reason: unknown, promise: Promise<unknown>) => void
      );
    }
  }
  return { escaped, value };
}

async function driveReplacementDiesBeforeReady(
  harness: DbHostExitHarness
): Promise<RestartWindowDrive> {
  const inFlight = harness.client.invoke("sessions.count", []);
  const settledInFlight = inFlight.then(
    () => null,
    (error: unknown) => error
  );
  await harness.settle();

  harness.children[0].exit(CRASH_EXIT_CODE);
  const inFlightRejection = await settledInFlight;

  harness.runRestartBackoff();
  await harness.settle();
  const forkedChildren = harness.children.length;

  harness.children[1]?.exit(REPLACEMENT_EXIT_CODE);
  await harness.settle();

  return { inFlightRejection, forkedChildren };
}

test("a replacement that dies mid-Init does not escape to the process handler", async () => {
  const harness = await startDbHostExitHarness();

  const { escaped, value: drive } = await collectEscapedRejections(() =>
    driveReplacementDiesBeforeReady(harness)
  );

  assert.equal(drive.forkedChildren, 2, "the ladder forked a replacement");
  assert.equal(
    harness.armedRestartCount(),
    2,
    `the replacement's death produced a handled spawn rejection; armed ${harness.armedRestartCount()}`
  );
  assert.match(
    String(drive.inFlightRejection),
    EXITED_CODE_1_RE,
    "the caller's own op was rejected by the exit it died on"
  );
  assert.deepEqual(
    escaped,
    [],
    "an exit inside the restart window must not reach handleUnhandledRejection, which shows the crash dialog and exits the app"
  );
});

test("the ladder re-arms when the replacement dies inside the restart window", async () => {
  const harness = await startDbHostExitHarness();

  const drive = await driveReplacementDiesBeforeReady(harness);

  assert.equal(drive.forkedChildren, 2, "the ladder forked a replacement");
  assert.equal(
    harness.armedRestartCount(),
    2,
    `the replacement's death armed a second attempt; armed ${harness.armedRestartCount()}`
  );
  assert.ok(
    harness.logs.some((line) => line.startsWith(RESTART_RETRY_PREFIX)),
    `the re-arm is reported, not silent; saw: ${harness.logs.join(" | ")}`
  );
});

test("a call queued across the doubled failure resolves against the healed host", async () => {
  const harness = await startDbHostExitHarness();
  const drive = await driveReplacementDiesBeforeReady(harness);
  assert.equal(drive.forkedChildren, 2, "the ladder forked a replacement");

  const queued = harness.client.invoke("sessions.count", []);
  harness.runRestartBackoff();
  await harness.settle();
  assert.equal(harness.children.length, 3, "the ladder forked a third child");

  harness.children[2].ready();
  await harness.settle();
  assert.ok(
    harness.children[2].invokedOps().includes("sessions.count"),
    "the queued call reached the healed replacement"
  );
  harness.children[2].resolveLastInvoke(7);
  assert.equal(await queued, 7, "the queued call resolves after healing");
});
