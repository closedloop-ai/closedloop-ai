import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import {
  describeInstanceLockHolder,
  InstanceLockHolderKind,
  type InstanceLockRecord,
} from "../src/main/lifecycle/cross-process-instance-lock.js";
import { E2E_EPHEMERAL_LOOPBACK_PORTS_ARG } from "../src/main/lifecycle/loopback-port-isolation.js";

type AppListener = (...args: unknown[]) => void;

const harness = vi.hoisted(() => ({
  lockPath: "",
  profileDir: "",
  isPackaged: false,
  electronLockGranted: true,
  listeners: new Map<string, AppListener[]>(),
  exitCodes: [] as number[],
  dialogs: [] as Array<{ message: string; exitsBefore: number }>,
  onExit: null as (() => void) | null,
  quitCalls: 0,
  constructions: [] as Array<string | null>,
}));

vi.mock("electron", () => {
  const on = (event: string, listener: AppListener) => {
    const list = harness.listeners.get(event) ?? [];
    list.push(listener);
    harness.listeners.set(event, list);
  };
  const app = {
    get isPackaged() {
      return harness.isPackaged;
    },
    setName: () => undefined,
    getName: () => "Closedloop",
    getVersion: () => "0.0.0-test",
    setAppUserModelId: () => undefined,
    commandLine: { appendSwitch: () => undefined },
    requestSingleInstanceLock: () => harness.electronLockGranted,
    getPath: () => harness.profileDir,
    setPath: () => undefined,
    setAboutPanelOptions: () => undefined,
    setAsDefaultProtocolClient: () => true,
    isReady: () => false,
    whenReady: () => Promise.resolve(),
    on,
    quit: () => {
      harness.quitCalls += 1;
    },
    exit: (code: number) => {
      harness.exitCodes.push(code);
      harness.onExit?.();
    },
  };
  return {
    app,
    dialog: {
      showErrorBox: () => undefined,
      showMessageBox: (options: { message: string }) => {
        harness.dialogs.push({
          message: options.message,
          exitsBefore: harness.exitCodes.length,
        });
        return Promise.resolve({ response: 0 });
      },
    },
    nativeTheme: { themeSource: "system" },
    protocol: { registerSchemesAsPrivileged: () => undefined },
    session: { defaultSession: {} },
    default: { app },
  };
});
vi.mock("../src/main/app.js", () => ({
  DesktopApplication: class {
    constructor() {
      harness.constructions.push(
        fs.existsSync(harness.lockPath)
          ? fs.readFileSync(harness.lockPath, "utf8")
          : null
      );
    }
  },
}));
vi.mock("../src/main/lifecycle/instance-lock-path.js", () => ({
  resolveInstanceLockPath: () => harness.lockPath,
}));
vi.mock("../src/main/logging/persistent-log.js", () => ({
  getMainLogFilePath: () => path.join(harness.profileDir, "main.log"),
  initializePersistentLogging: () => undefined,
}));
vi.mock("../src/main/profiling/main-profiling-session.js", () => ({
  startMainContentTracing: () => undefined,
  startMainProfiling: () => undefined,
  withProfilingExit: (exit: (code: number) => void) => exit,
}));
vi.mock("../src/main/cost/harness-result-retention-sweep.js", () => ({
  startHarnessResultRetentionSweep: () => ({ stop: () => undefined }),
}));
vi.mock("../src/main/telemetry/process-exception-telemetry-bridge.js", () => ({
  processExceptionTelemetryBridge: {
    emitProcessException: () => undefined,
    flushTelemetry: () => Promise.resolve(),
  },
}));
vi.mock("../src/main/settings/content-security-policy.js", () => ({
  installAppContentSecurityPolicy: () => undefined,
}));
vi.mock("../src/main/lifecycle/userdata-migration.js", () => ({
  migrateLegacyUserDataDirectory: () => undefined,
}));

const { run } = await import("../src/main/startup.js");

let uncaughtListenersBefore: NodeJS.UncaughtExceptionListener[];
let rejectionListenersBefore: NodeJS.UnhandledRejectionListener[];
let originalArgv: string[];
let workDir: string;

beforeEach(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "instance-lock-startup-"));
  harness.lockPath = path.join(workDir, ".closedloop", "instance.lock");
  harness.profileDir = path.join(workDir, "profile");
  harness.isPackaged = false;
  harness.electronLockGranted = true;
  harness.listeners.clear();
  harness.exitCodes = [];
  harness.dialogs = [];
  harness.onExit = null;
  harness.quitCalls = 0;
  harness.constructions = [];
  originalArgv = process.argv;
  uncaughtListenersBefore = process.listeners("uncaughtException");
  rejectionListenersBefore = process.listeners("unhandledRejection");
});

afterEach(() => {
  for (const listener of harness.listeners.get("quit") ?? []) {
    listener();
  }
  process.argv = originalArgv;
  for (const listener of process.listeners("uncaughtException")) {
    if (!uncaughtListenersBefore.includes(listener)) {
      process.off("uncaughtException", listener);
    }
  }
  for (const listener of process.listeners("unhandledRejection")) {
    if (!rejectionListenersBefore.includes(listener)) {
      process.off("unhandledRejection", listener);
    }
  }
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe("Desktop startup and the cross-process instance lock", () => {
  test("while the daemon holds the lock, Desktop shows the holder line, then exits non-zero without constructing the application", async () => {
    const holder = writeHolder(InstanceLockHolderKind.Daemon);

    await runUntilExit();

    assert.deepEqual(harness.dialogs, [
      { message: describeInstanceLockHolder(holder), exitsBefore: 0 },
    ]);
    assert.deepEqual(harness.constructions, []);
    assert.deepEqual(
      fs
        .readdirSync(workDir, { recursive: true, encoding: "utf8" })
        .filter(
          (entry) =>
            path.join(workDir, entry) !== harness.lockPath &&
            fs.statSync(path.join(workDir, entry)).isFile()
        ),
      [],
      "no store may be opened beside the lock"
    );
    assert.deepEqual(harness.exitCodes, [1]);
    assert.equal(harness.listeners.has("ready"), false);
    assert.deepEqual(
      JSON.parse(fs.readFileSync(harness.lockPath, "utf8")),
      holder
    );
  });

  test("with no holder, Desktop takes the lock before constructing the application and releases it on quit", () => {
    run();

    assert.equal(harness.constructions.length, 1);
    const atConstruction = harness.constructions[0];
    assert.ok(
      atConstruction,
      "the lock must exist when the application is constructed"
    );
    const record = JSON.parse(atConstruction);
    assert.equal(record.kind, InstanceLockHolderKind.Desktop);
    assert.equal(record.pid, process.pid);
    assert.deepEqual(harness.exitCodes, []);

    for (const listener of harness.listeners.get("quit") ?? []) {
      listener();
    }
    assert.equal(fs.existsSync(harness.lockPath), false);
  });

  test("taking the lock leaves termination signals to Electron's own handler", () => {
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
    const before = signals.map((signal) => process.listenerCount(signal));

    run();

    assert.ok(fs.existsSync(harness.lockPath), "the lock must be held");
    assert.deepEqual(
      signals.map((signal) => process.listenerCount(signal)),
      before
    );
  });

  test("a launch that loses Electron's own lock quits without touching the instance lock", () => {
    harness.electronLockGranted = false;

    run();

    assert.equal(harness.quitCalls, 1);
    assert.deepEqual(harness.exitCodes, []);
    assert.deepEqual(harness.constructions, []);
    assert.equal(fs.existsSync(harness.lockPath), false);
  });

  test("an isolated unpackaged launch starts beside a daemon-held lock", () => {
    writeHolder(InstanceLockHolderKind.Daemon);
    process.argv = [...originalArgv, E2E_EPHEMERAL_LOOPBACK_PORTS_ARG];

    run();

    assert.equal(harness.constructions.length, 1);
    assert.deepEqual(harness.exitCodes, []);
  });

  test("a packaged launch ignores the isolation argument and still refuses", async () => {
    writeHolder(InstanceLockHolderKind.Daemon);
    harness.isPackaged = true;
    process.argv = [...originalArgv, E2E_EPHEMERAL_LOOPBACK_PORTS_ARG];

    await runUntilExit();

    assert.deepEqual(harness.constructions, []);
    assert.deepEqual(harness.exitCodes, [1]);
  });

  test("another live Desktop profile holding the lock does not stop this launch", () => {
    const holder = writeHolder(InstanceLockHolderKind.Desktop);

    run();

    assert.equal(harness.constructions.length, 1);
    assert.equal(harness.constructions[0], JSON.stringify(holder));
    assert.deepEqual(harness.exitCodes, []);
  });

  test("a lock path that cannot be created leaves Desktop starting as before", () => {
    fs.writeFileSync(path.join(workDir, ".closedloop"), "not a directory");

    run();

    assert.equal(harness.constructions.length, 1);
    assert.deepEqual(harness.exitCodes, []);
  });
});

function runUntilExit(): Promise<void> {
  const exited = new Promise<void>((resolve) => {
    harness.onExit = resolve;
  });
  run();
  return exited;
}

function writeHolder(kind: InstanceLockHolderKind): InstanceLockRecord {
  const record: InstanceLockRecord = {
    pid: process.ppid,
    kind,
    startedAt: new Date().toISOString(),
    version: "0.0.0-test",
  };
  fs.mkdirSync(path.dirname(harness.lockPath), { recursive: true });
  fs.writeFileSync(harness.lockPath, JSON.stringify(record));
  return record;
}
