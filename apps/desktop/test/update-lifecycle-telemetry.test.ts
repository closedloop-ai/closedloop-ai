import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  UpdateEvent,
  UpdateFailureReason,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { afterEach, test } from "vitest";
import {
  createBeforeQuitHandler,
  type ShutdownLifecycleApplication,
} from "../src/main/lifecycle/shutdown-lifecycle.js";
import type { DesktopUpdateEventInput } from "../src/main/telemetry/app-otel-runtime-update.js";
import {
  buildUpdateLifecycleRecord,
  isPostRestartUpdateEvent,
} from "../src/main/telemetry/app-otel-runtime-update.js";
import {
  classifyUpdateFailureReason,
  resolveCurrentVersionAgeDays,
  resolveUpdateAttemptOutcome,
} from "../src/main/update/update-attempt-record.js";
import {
  createDesktopUpdateLifecycleReporter,
  type DesktopUpdateLifecycleReporter,
  type UpdateTelemetryTimerHandle,
} from "../src/main/update/update-lifecycle-telemetry.js";
import {
  createUpdateTelemetryStore,
  UPDATE_TELEMETRY_STATE_FILENAME,
} from "../src/main/update/update-telemetry-store.js";

const OLD_VERSION = "0.16.696";
const NEW_VERSION = "0.16.1451";
const OTHER_VERSION = "0.16.1285";

const temporaryDirectories: string[] = [];

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

function createStoreDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "cl-update-telemetry-"));
  temporaryDirectories.push(directory);
  return directory;
}

function createProcessLifetime(options: {
  storeDirectory: string;
  runningVersion: string;
  isTelemetryLive?: boolean;
  emitSucceeds?: boolean;
  nowMs?: number;
}): {
  reporter: DesktopUpdateLifecycleReporter;
  emitted: DesktopUpdateEventInput[];
  elapseStabilityWindow: () => void;
} {
  const emitted: DesktopUpdateEventInput[] = [];
  const timerCallbacks = new Map<UpdateTelemetryTimerHandle, () => void>();
  const isTelemetryLive = options.isTelemetryLive ?? true;
  const emitSucceeds = options.emitSucceeds ?? true;
  const reporter = createDesktopUpdateLifecycleReporter({
    getCurrentVersion: () => options.runningVersion,
    emit: (input) => {
      if (!(isTelemetryLive && emitSucceeds)) {
        return false;
      }
      emitted.push(input);
      return true;
    },
    store: createUpdateTelemetryStore(options.storeDirectory),
    isTelemetryLive: () => isTelemetryLive,
    now: () => options.nowMs ?? 1_000_000,
    setTimeoutFn: (callback) => {
      const handle: UpdateTelemetryTimerHandle = {};
      timerCallbacks.set(handle, callback);
      return handle;
    },
    clearTimeoutFn: (handle) => {
      timerCallbacks.delete(handle);
    },
  });
  return {
    reporter,
    emitted,
    elapseStabilityWindow() {
      for (const [handle, callback] of [...timerCallbacks]) {
        timerCallbacks.delete(handle);
        callback();
      }
    },
  };
}

function runUpgradeInitiatingProcess(storeDirectory: string): {
  emitted: DesktopUpdateEventInput[];
} {
  const lifetime = createProcessLifetime({
    storeDirectory,
    runningVersion: OLD_VERSION,
  });
  lifetime.reporter.checked(NEW_VERSION);
  lifetime.reporter.available(NEW_VERSION);
  lifetime.reporter.downloadStarted(NEW_VERSION);
  lifetime.reporter.downloadSucceeded(NEW_VERSION);
  lifetime.reporter.installStarted(NEW_VERSION);
  lifetime.reporter.flushPendingTerminalRecord();
  lifetime.reporter.restartInitiated(NEW_VERSION);
  return { emitted: lifetime.emitted };
}

test("an upgrade that restarts back onto the OLD version is recorded as a failure", () => {
  const storeDirectory = createStoreDirectory();

  const initiating = runUpgradeInitiatingProcess(storeDirectory);
  assert.equal(
    initiating.emitted.some((record) => isPostRestartUpdateEvent(record.event)),
    false,
    "the pre-restart process emitted a post-restart terminal event"
  );

  const relaunched = createProcessLifetime({
    storeDirectory,
    runningVersion: OLD_VERSION,
  });
  relaunched.reporter.onBoot();
  relaunched.elapseStabilityWindow();

  const terminal = relaunched.emitted.filter((record) =>
    isPostRestartUpdateEvent(record.event)
  );
  assert.equal(terminal.length, 1, "expected exactly one terminal record");
  assert.equal(terminal[0]?.event, UpdateEvent.RestartFailed);
  assert.equal(
    terminal[0]?.failureReason,
    UpdateFailureReason.VersionUnchanged
  );
  assert.equal(terminal[0]?.fromVersion, OLD_VERSION);
  assert.equal(
    terminal[0]?.toVersion,
    NEW_VERSION,
    "the failure must still name the version the upgrade was FOR"
  );
});

test("an upgrade that restarts onto the expected version is recorded as a success exactly once", () => {
  const storeDirectory = createStoreDirectory();
  runUpgradeInitiatingProcess(storeDirectory);

  const relaunched = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
  });
  relaunched.reporter.onBoot();
  relaunched.elapseStabilityWindow();

  const terminal = relaunched.emitted.filter((record) =>
    isPostRestartUpdateEvent(record.event)
  );
  assert.equal(terminal.length, 1);
  assert.equal(terminal[0]?.event, UpdateEvent.RestartedOnNewVersion);
  assert.equal(terminal[0]?.bootAttempts, 1);
  assert.equal(terminal[0]?.failureReason, undefined);

  const later = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
  });
  later.reporter.onBoot();
  later.elapseStabilityWindow();
  assert.deepEqual(
    later.emitted.filter((record) => isPostRestartUpdateEvent(record.event)),
    []
  );
});

test("a landing on a version nobody predicted is reported as such, not folded into either outcome", () => {
  const storeDirectory = createStoreDirectory();
  runUpgradeInitiatingProcess(storeDirectory);

  const relaunched = createProcessLifetime({
    storeDirectory,
    runningVersion: OTHER_VERSION,
  });
  relaunched.reporter.onBoot();
  relaunched.elapseStabilityWindow();

  const terminal = relaunched.emitted.filter((record) =>
    isPostRestartUpdateEvent(record.event)
  );
  assert.equal(terminal[0]?.event, UpdateEvent.RestartFailed);
  assert.equal(
    terminal[0]?.failureReason,
    UpdateFailureReason.UnexpectedVersion
  );
});

test("a boot that dies inside the stability window is reported as a crash, not a clean upgrade", () => {
  const storeDirectory = createStoreDirectory();
  runUpgradeInitiatingProcess(storeDirectory);

  const crashedBoot = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
  });
  crashedBoot.reporter.onBoot();
  assert.deepEqual(
    crashedBoot.emitted.filter((record) =>
      isPostRestartUpdateEvent(record.event)
    ),
    [],
    "a boot that died inside the window must not have reported"
  );

  const survivingBoot = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
  });
  survivingBoot.reporter.onBoot();
  survivingBoot.elapseStabilityWindow();

  const terminal = survivingBoot.emitted.filter((record) =>
    isPostRestartUpdateEvent(record.event)
  );
  assert.equal(terminal[0]?.event, UpdateEvent.RestartFailed);
  assert.equal(terminal[0]?.failureReason, UpdateFailureReason.CrashOnBoot);
  assert.equal(terminal[0]?.bootAttempts, 2);
});

test("a graceful quit inside the stability window settles the attempt instead of looking like a crash", () => {
  const storeDirectory = createStoreDirectory();
  runUpgradeInitiatingProcess(storeDirectory);

  const quickQuit = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
  });
  quickQuit.reporter.onBoot();
  quickQuit.reporter.flushPendingTerminalRecord();

  const terminal = quickQuit.emitted.filter((record) =>
    isPostRestartUpdateEvent(record.event)
  );
  assert.equal(terminal[0]?.event, UpdateEvent.RestartedOnNewVersion);
  assert.equal(terminal[0]?.failureReason, undefined);

  const nextLaunch = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
  });
  nextLaunch.reporter.onBoot();
  nextLaunch.elapseStabilityWindow();
  assert.deepEqual(
    nextLaunch.emitted.filter((record) =>
      isPostRestartUpdateEvent(record.event)
    ),
    []
  );
});

test("a boot with no telemetry neither consumes the attempt nor counts against it", () => {
  const storeDirectory = createStoreDirectory();
  runUpgradeInitiatingProcess(storeDirectory);

  const darkBoot = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
    isTelemetryLive: false,
  });
  darkBoot.reporter.onBoot();
  darkBoot.elapseStabilityWindow();
  assert.deepEqual(darkBoot.emitted, []);

  const recoveredBoot = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
  });
  recoveredBoot.reporter.onBoot();
  recoveredBoot.elapseStabilityWindow();

  const terminal = recoveredBoot.emitted.filter((record) =>
    isPostRestartUpdateEvent(record.event)
  );
  assert.equal(terminal[0]?.event, UpdateEvent.RestartedOnNewVersion);
  assert.equal(terminal[0]?.bootAttempts, 1);
});

test("a terminal record the runtime REJECTS neither consumes the attempt nor counts as a crash", () => {
  const storeDirectory = createStoreDirectory();
  runUpgradeInitiatingProcess(storeDirectory);

  const rejectedBoot = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
    emitSucceeds: false,
  });
  rejectedBoot.reporter.onBoot();
  rejectedBoot.elapseStabilityWindow();
  assert.deepEqual(rejectedBoot.emitted, []);

  const retryBoot = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
  });
  retryBoot.reporter.onBoot();
  retryBoot.elapseStabilityWindow();

  const terminal = retryBoot.emitted.filter((record) =>
    isPostRestartUpdateEvent(record.event)
  );
  assert.equal(terminal.length, 1);
  assert.equal(terminal[0]?.event, UpdateEvent.RestartedOnNewVersion);
  assert.equal(terminal[0]?.bootAttempts, 1);
});

test("a pre-restart record the runtime rejects is retried, not permanently suppressed", () => {
  const storeDirectory = createStoreDirectory();
  const rejecting = createProcessLifetime({
    storeDirectory,
    runningVersion: OLD_VERSION,
    emitSucceeds: false,
  });
  rejecting.reporter.available(NEW_VERSION);
  assert.deepEqual(rejecting.emitted, []);

  const accepting = createProcessLifetime({
    storeDirectory,
    runningVersion: OLD_VERSION,
  });
  accepting.reporter.available(NEW_VERSION);
  accepting.reporter.available(NEW_VERSION);
  assert.deepEqual(
    accepting.emitted.map((record) => record.event),
    [UpdateEvent.Available]
  );
});

test("an install blocked by a read-only volume is its own event, not a permission download failure", () => {
  const storeDirectory = createStoreDirectory();
  const lifetime = createProcessLifetime({
    storeDirectory,
    runningVersion: OLD_VERSION,
  });
  lifetime.reporter.installBlocked(NEW_VERSION);
  lifetime.reporter.downloadFailed(
    NEW_VERSION,
    "EACCES: permission denied while staging"
  );

  assert.deepEqual(
    lifetime.emitted.map((record) => record.event),
    [UpdateEvent.InstallBlocked, UpdateEvent.DownloadFailed]
  );
});

test("a corrupt store file is discarded rather than trusted for a version expectation", () => {
  const storeDirectory = createStoreDirectory();
  writeFileSync(
    join(storeDirectory, UPDATE_TELEMETRY_STATE_FILENAME),
    '{"pendingAttempt":{"toVersion":',
    "utf8"
  );

  const booted = createProcessLifetime({
    storeDirectory,
    runningVersion: NEW_VERSION,
  });
  booted.reporter.onBoot();
  booted.elapseStabilityWindow();
  assert.deepEqual(booted.emitted, []);
});

test("the pre-restart events report the from-to pair once per attempt", () => {
  const storeDirectory = createStoreDirectory();
  const lifetime = createProcessLifetime({
    storeDirectory,
    runningVersion: OLD_VERSION,
  });
  lifetime.reporter.available(NEW_VERSION);
  lifetime.reporter.available(NEW_VERSION);
  lifetime.reporter.downloadStarted(NEW_VERSION);
  lifetime.reporter.downloadStarted(NEW_VERSION);

  assert.deepEqual(
    lifetime.emitted.map((record) => record.event),
    [UpdateEvent.Available, UpdateEvent.DownloadStarted]
  );
  assert.equal(lifetime.emitted[0]?.fromVersion, OLD_VERSION);
  assert.equal(lifetime.emitted[0]?.toVersion, NEW_VERSION);
});

test("a check that offered nothing omits the target version rather than echoing the installed one", () => {
  const storeDirectory = createStoreDirectory();
  const lifetime = createProcessLifetime({
    storeDirectory,
    runningVersion: OLD_VERSION,
  });
  lifetime.reporter.checked();

  assert.equal(lifetime.emitted[0]?.event, UpdateEvent.Check);
  assert.equal(lifetime.emitted[0]?.toVersion, undefined);
});

test("a raw updater error is classified, and its message never reaches the record", () => {
  const storeDirectory = createStoreDirectory();
  const lifetime = createProcessLifetime({
    storeDirectory,
    runningVersion: OLD_VERSION,
  });
  lifetime.reporter.downloadFailed(
    NEW_VERSION,
    "Error: EACCES: permission denied, open '/Users/someone/Library/Caches/app.zip'"
  );

  const record = lifetime.emitted[0];
  assert.equal(record?.event, UpdateEvent.DownloadFailed);
  assert.equal(record?.failureReason, UpdateFailureReason.Permission);
  const serialized = JSON.stringify(
    buildUpdateLifecycleRecord(record as DesktopUpdateEventInput)
  );
  assert.equal(
    serialized.includes("someone"),
    false,
    "a user path reached the keyless record"
  );
});

test("failure classification prefers the specific diagnosis over the broad download bucket", () => {
  assert.equal(
    classifyUpdateFailureReason("failed to download update: ENOSPC"),
    UpdateFailureReason.Disk
  );
  assert.equal(
    classifyUpdateFailureReason("could not verify code signature of update"),
    UpdateFailureReason.Signature
  );
  assert.equal(
    classifyUpdateFailureReason("net::ERR_CONNECTION_REFUSED"),
    UpdateFailureReason.DownloadError
  );
  assert.equal(
    classifyUpdateFailureReason("something nobody has seen before"),
    UpdateFailureReason.Unknown
  );
});

test("the built record carries the contract's attribute keys", () => {
  const record = buildUpdateLifecycleRecord({
    event: UpdateEvent.RestartFailed,
    fromVersion: OLD_VERSION,
    toVersion: NEW_VERSION,
    failureReason: UpdateFailureReason.VersionUnchanged,
    bootAttempts: 1,
  });
  assert.equal(
    record.attributes[TelemetryAttribute.UpdateEvent],
    "restart_failed"
  );
  assert.equal(
    record.attributes[TelemetryAttribute.UpdateFromVersion],
    OLD_VERSION
  );
  assert.equal(
    record.attributes[TelemetryAttribute.UpdateToVersion],
    NEW_VERSION
  );
  assert.equal(
    record.attributes[TelemetryAttribute.UpdateFailureReason],
    "version_unchanged"
  );
  assert.equal(record.attributes[TelemetryAttribute.UpdateBootAttempts], 1);
});

test("the outcome resolver never calls a mismatched version a success", () => {
  for (const running of [OLD_VERSION, OTHER_VERSION]) {
    const outcome = resolveUpdateAttemptOutcome(
      { fromVersion: OLD_VERSION, toVersion: NEW_VERSION, bootAttempts: 1 },
      running
    );
    assert.notEqual(outcome.event, UpdateEvent.RestartedOnNewVersion);
    assert.equal(outcome.event, UpdateEvent.RestartFailed);
  }
});

test("upgrade-lag age is absent, never zero, when it was not measured", () => {
  const nowMs = 10 * 24 * 60 * 60 * 1000;
  assert.equal(resolveCurrentVersionAgeDays(undefined, nowMs), undefined);
  assert.equal(resolveCurrentVersionAgeDays(nowMs + 5000, nowMs), undefined);
  assert.equal(
    resolveCurrentVersionAgeDays(nowMs - 3 * 24 * 60 * 60 * 1000, nowMs),
    3
  );
});

test("a check reports how long this installation has been on its current version", () => {
  const storeDirectory = createStoreDirectory();
  const dayMs = 24 * 60 * 60 * 1000;
  const firstBootMs = 100 * dayMs;

  const firstRun = createProcessLifetime({
    storeDirectory,
    runningVersion: OLD_VERSION,
    nowMs: firstBootMs,
  });
  firstRun.reporter.onBoot();

  const laterRun = createProcessLifetime({
    storeDirectory,
    runningVersion: OLD_VERSION,
    nowMs: firstBootMs + 12 * dayMs,
  });
  laterRun.reporter.onBoot();
  laterRun.reporter.checked(NEW_VERSION);

  const check = laterRun.emitted.find(
    (record) => record.event === UpdateEvent.Check
  );
  assert.equal(check?.currentVersionAgeDays, 12);
  assert.equal(check?.fromVersion, OLD_VERSION);
  assert.equal(
    check?.toVersion,
    NEW_VERSION,
    "the lag pair needs the offered release beside the installed one"
  );
});

test("the before-quit update handoff runs AFTER the shutdown that emits the restart record", async () => {
  const order: string[] = [];
  const application: ShutdownLifecycleApplication = {
    setQuitting() {},
    shutdown() {
      order.push("shutdown");
      return Promise.resolve("clean" as const);
    },
    reportShutdownFailure() {
      order.push("shutdown-failure");
    },
    isApplyingUpdate: () => true,
    finishUpdateInstall() {
      order.push("finishUpdateInstall");
    },
  };
  const handler = createBeforeQuitHandler({
    application,
    exit: () => {
      order.push("exit");
    },
    logInfo: () => {},
    logError: () => {},
  });
  handler({
    preventDefault: () => {},
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(order, ["shutdown", "finishUpdateInstall"]);
});
