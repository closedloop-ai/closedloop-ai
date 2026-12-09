import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { CollectionMode } from "../src/main/collectors/engine/collection-mode.js";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import {
  createHarnessWatcher,
  HarnessImportOutcome,
} from "../src/main/collectors/engine/watcher.js";
import type { HarnessCollector } from "../src/main/collectors/types.js";
import { DbHostExitError } from "../src/shared/db-host-exit-error.js";
import { fakeCollector } from "./normalized-session-test-utils.js";
import { waitForCondition } from "./wait-for-condition.js";

const REDRIVE_WAIT_MS = 5000;

function failingCollector(error: Error): HarnessCollector {
  return {
    ...fakeCollector("claude"),
    listSources: () => {
      throw error;
    },
  };
}

function waitFor(predicate: () => boolean, describe: () => string) {
  return waitForCondition(
    predicate,
    REDRIVE_WAIT_MS,
    1,
    () => `condition not met within the bound; ${describe()}`
  );
}

type ExhaustionRun = {
  completeCalls: number;
  retriesExhaustedCalls: number;
  timeoutCalls: number;
  progress: ReturnType<CollectorManager["getIngestProgress"]>;
};

async function runUntilRetryBudgetSpent(
  collectionMode: CollectionMode = "watcher"
): Promise<ExhaustionRun> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-6207-exhaustion-"));
  const logs: string[] = [];
  let completeCalls = 0;
  let retriesExhaustedCalls = 0;
  let timeoutCalls = 0;
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: () => ({ skipped: false, reactivated: false }),
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => collectionMode,
      catchupPollMs: null,
      log: (message: string) => logs.push(message),
      onBootImportComplete: () => {
        completeCalls++;
      },
      onBootImportRetriesExhausted: () => {
        retriesExhaustedCalls++;
      },
      onBootImportTimeout: () => {
        timeoutCalls++;
      },
      collectors: [
        failingCollector(
          new DbHostExitError(0, true, "db-host exited (code: 0)")
        ),
      ],
    });
    manager.start();
    try {
      await waitFor(
        () => retriesExhaustedCalls + completeCalls > 0,
        () =>
          `the boot import never reached a terminal state; saw ${JSON.stringify(logs)}`
      );
      return {
        completeCalls,
        retriesExhaustedCalls,
        timeoutCalls,
        progress: manager.getIngestProgress(),
      };
    } finally {
      await manager.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("a boot import whose retry budget is spent does not fire completion", async () => {
  const run = await runUntilRetryBudgetSpent();

  assert.equal(
    run.completeCalls,
    0,
    "onBootImportComplete fires post-boot maintenance and, through it, the cloud-read import-complete gate — it must not fire over sources that were never imported"
  );
  assert.equal(
    run.retriesExhaustedCalls,
    1,
    "the exhausted budget must settle the boot import into its own degraded terminal, exactly once"
  );
  assert.equal(
    run.timeoutCalls,
    0,
    "the import DID settle, so this is not the watchdog's wedged-import case"
  );
});

test("the readiness gate reports the spent retry budget as degraded, not complete", async () => {
  const run = await runUntilRetryBudgetSpent();

  assert.equal(
    run.progress.complete,
    false,
    "`complete` is what the splash and the sessions summary latch on; an import that gave up has not completed"
  );
  assert.equal(
    run.progress.retriesExhausted,
    true,
    "the degraded terminal must be reported, or the UI has nothing honest to resolve on and waits forever"
  );
  assert.equal(
    run.progress.timedOut,
    false,
    "the three terminal claims stay distinguishable: this one settled, it did not time out"
  );
});

test("a timeout followed by an exhausted budget still refuses completion", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-6207-timeout-first-"));
  let completeCalls = 0;
  let retriesExhaustedCalls = 0;
  let timeoutCalls = 0;
  const firstScan = createGate();
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: () => ({ skipped: false, reactivated: false }),
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      catchupPollMs: null,
      bootImportWatchdogMs: 1,
      waitForRendererBackgroundSlot: () => firstScan.gate,
      log: () => {},
      onBootImportComplete: () => {
        completeCalls++;
      },
      onBootImportRetriesExhausted: () => {
        retriesExhaustedCalls++;
      },
      onBootImportTimeout: () => {
        timeoutCalls++;
      },
      collectors: [
        failingCollector(
          new DbHostExitError(0, true, "db-host exited (code: 0)")
        ),
      ],
    });
    manager.start();
    try {
      await waitFor(
        () => timeoutCalls > 0,
        () => "the watchdog never fired"
      );
      firstScan.open();
      await waitFor(
        () => retriesExhaustedCalls + completeCalls > 0,
        () => "the boot import never settled after the timeout"
      );
      assert.equal(
        completeCalls,
        0,
        "a late settle after a timeout must not claim completion when the re-drive budget was spent — that is this ticket's defect on the timeout-first path"
      );
      assert.equal(
        retriesExhaustedCalls,
        1,
        "the exhaustion is still news after the watchdog fired: the import had not ended when the bound elapsed"
      );
    } finally {
      firstScan.open();
      await manager.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a timeout followed by a clean settle still refuses completion", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-6207-timeout-clean-"));
  const settleAfterTimeoutLog =
    "boot import settled after the watchdog had already given up on it";
  const logs: string[] = [];
  let completeCalls = 0;
  let retriesExhaustedCalls = 0;
  let timeoutCalls = 0;
  const firstScan = createGate();
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: () => ({ skipped: false, reactivated: false }),
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      catchupPollMs: null,
      bootImportWatchdogMs: 1,
      waitForRendererBackgroundSlot: () => firstScan.gate,
      log: (message: string) => logs.push(message),
      onBootImportComplete: () => {
        completeCalls++;
      },
      onBootImportRetriesExhausted: () => {
        retriesExhaustedCalls++;
      },
      onBootImportTimeout: () => {
        timeoutCalls++;
      },
      collectors: [fakeCollector("claude")],
    });
    manager.start();
    try {
      await waitFor(
        () => timeoutCalls > 0,
        () => "the watchdog never fired"
      );
      firstScan.open();
      await waitFor(
        () =>
          completeCalls > 0 ||
          logs.some((line) => line.includes(settleAfterTimeoutLog)),
        () =>
          `the boot import never settled after the timeout; saw ${JSON.stringify(logs)}`
      );
      assert.equal(
        completeCalls,
        0,
        "a clean settle after a timeout must not claim completion — the renderer was already told this boot import was degraded, and completing it fires post-boot maintenance and the cloud-read cutover over sources the watchdog stopped accounting for"
      );
      assert.equal(
        retriesExhaustedCalls,
        0,
        "no re-drive budget was spent in this case; if this fires, the collector failed and the case has stopped covering the CLEAN settle it names"
      );
      const progress = manager.getIngestProgress();
      assert.equal(
        progress.complete,
        false,
        "the readiness gate must not report a timed-out boot import as complete"
      );
      assert.equal(
        progress.timedOut,
        true,
        "the degraded timed-out terminal must survive the late settle rather than be retracted by it"
      );
    } finally {
      firstScan.open();
      await manager.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a hooks-mode boot import that abandoned its only pass does not fire completion", async () => {
  const run = await runUntilRetryBudgetSpent("hooks");

  assert.equal(
    run.completeCalls,
    0,
    "the deferred lane has no re-drive loop, so its abandoned pass is the end of that harness's boot import — claiming completion is this ticket's defect on the hooks path"
  );
  assert.equal(
    run.retriesExhaustedCalls,
    1,
    "it must settle into the degraded terminal instead, exactly once"
  );
  assert.equal(
    run.progress.complete,
    false,
    "and report that terminal to the renderer, or the readiness surfaces resolve on a completion that never happened"
  );
  assert.equal(
    run.progress.retriesExhausted,
    true,
    "the degraded terminal is the honest claim the UI has to resolve on"
  );
});

test("the watcher re-queues an incomplete pass but not an exhausted one", async () => {
  const outcomes = [
    HarnessImportOutcome.Incomplete,
    HarnessImportOutcome.Incomplete,
    HarnessImportOutcome.RetriesExhausted,
    HarnessImportOutcome.Completed,
  ];
  let sweeps = 0;
  const watcher = createHarnessWatcher({
    roots: () => [],
    match: () => true,
    runImport: (events) => {
      assert.equal(events, null, "only the full sweep is under test here");
      const outcome = outcomes[sweeps] ?? HarnessImportOutcome.Completed;
      sweeps++;
      return Promise.resolve({ outcome });
    },
    catchupPollMs: null,
  });

  await watcher.start();
  watcher.stop();

  assert.equal(
    sweeps,
    3,
    "an exhausted pass must end the immediate re-drive chain, and only that chain"
  );
});

function createGate(): { gate: Promise<void>; open: () => void } {
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { gate, open };
}
