import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import {
  handleUncaughtException,
  handleUnhandledRejection,
} from "../src/main/lifecycle/error-handlers.js";
import { createProcessExceptionTelemetryBridge } from "../src/main/telemetry/process-exception-telemetry-bridge.js";
import { OBSERVABILITY_SHUTDOWN_DEADLINE_MS } from "../src/main/telemetry/shutdown-deadline.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

afterEach(() => {
  nodeTestTimers.reset();
});

type CrashRun = {
  order: string[];
  exits: number[];
  deps: {
    emitException: (error: unknown) => void;
    flushTelemetry: () => Promise<void>;
    log: (msg: string) => void;
    exit: (code: number) => void;
    showDialog: (title: string, body: string) => void;
  };
};

function createCrashRun(flush: () => Promise<void>): CrashRun {
  const order: string[] = [];
  const exits: number[] = [];
  return {
    order,
    exits,
    deps: {
      emitException: () => order.push("emit"),
      flushTelemetry: () => {
        order.push("flush");
        return flush();
      },
      log: () => undefined,
      exit: (code) => {
        order.push("exit");
        exits.push(code);
      },
      showDialog: () => order.push("dialog"),
    },
  };
}

test("an uncaught exception flushes telemetry before it exits", async () => {
  let flushResolved = false;
  const run = createCrashRun(async () => {
    await Promise.resolve();
    flushResolved = true;
  });

  await handleUncaughtException(new Error("boom"), run.deps);

  assert.deepEqual(run.order, ["emit", "dialog", "flush", "exit"]);
  assert.ok(
    flushResolved,
    "the flush must have SETTLED before exit was called"
  );
  assert.deepEqual(run.exits, [1]);
});

test("an unhandled Error rejection flushes telemetry before it exits", async () => {
  let flushResolved = false;
  const run = createCrashRun(async () => {
    await Promise.resolve();
    flushResolved = true;
  });

  await handleUnhandledRejection(new Error("boom"), run.deps);

  assert.deepEqual(run.order, ["emit", "dialog", "flush", "exit"]);
  assert.ok(
    flushResolved,
    "the flush must have SETTLED before exit was called"
  );
  assert.deepEqual(run.exits, [1]);
});

test("a non-Error rejection flushes even though it does not exit", async () => {
  const run = createCrashRun(() => Promise.resolve());

  await handleUnhandledRejection("plain string reason", run.deps);

  assert.deepEqual(run.order, ["emit", "flush"]);
  assert.deepEqual(run.exits, [], "this branch must not exit");
});

test("a never-resolving flush is capped and still exits (ISS-6328)", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  const run = createCrashRun(() => new Promise<void>(() => undefined));

  const handled = handleUncaughtException(new Error("boom"), run.deps);
  await Promise.resolve();
  assert.deepEqual(
    run.exits,
    [],
    "exit must not happen while the flush is still pending"
  );

  nodeTestTimers.tick(OBSERVABILITY_SHUTDOWN_DEADLINE_MS);
  await handled;

  assert.deepEqual(run.order, ["emit", "dialog", "flush", "exit"]);
  assert.deepEqual(run.exits, [1], "the deadline must release the exit");
});

test("a rejected flush does not stop the crash path", async () => {
  const run = createCrashRun(() => Promise.reject(new Error("relay wedged")));

  await handleUncaughtException(new Error("boom"), run.deps);

  assert.deepEqual(run.order, ["emit", "dialog", "flush", "exit"]);
  assert.deepEqual(run.exits, [1]);
});

test("a handler with no flush dependency still exits", async () => {
  const order: string[] = [];
  const exits: number[] = [];

  await handleUncaughtException(new Error("boom"), {
    emitException: () => order.push("emit"),
    log: () => undefined,
    exit: (code) => {
      order.push("exit");
      exits.push(code);
    },
    showDialog: () => order.push("dialog"),
  });

  assert.deepEqual(order, ["emit", "dialog", "exit"]);
  assert.deepEqual(exits, [1]);
});

test("the bridge flushes through the bound runtime, and no-ops without one", async () => {
  const bridge = createProcessExceptionTelemetryBridge();

  await bridge.flushTelemetry();

  const flush = vi.fn(() => Promise.resolve());
  bridge.bindRuntime({
    start: () => Promise.resolve(),
    emitAppLifecycleEvent: () => undefined,
    emitAppExceptionEvent: () => undefined,
    emitSanitizedAppExceptionEvent: () => undefined,
    emitIpcPerfEvent: () => undefined,
    emitSyncBatchEvent: () => undefined,
    emitImportHealthEvent: () => undefined,
    emitAuthFailureEvent: () => false,
    emitDeadEndEvent: () => true,
    emitGenAiRequestEvent: () => undefined,
    emitOnboardingEvent: () => undefined,
    emitOnboardingDiscardEvent: () => undefined,
    emitUpdateEvent: () => true,
    flush,
    shutdown: () => Promise.resolve(),
    getBufferedRecords: () => [],
    resetBuffer: () => undefined,
    exportExternalRecords: () => ({
      ok: true,
      acceptedRecords: 0,
      droppedRecordsCount: 0,
    }),
  });

  await bridge.flushTelemetry();
  assert.equal(flush.mock.calls.length, 1);

  bridge.clearRuntime();
  await bridge.flushTelemetry();
  assert.equal(
    flush.mock.calls.length,
    1,
    "a cleared runtime must not be flushed again"
  );
});
