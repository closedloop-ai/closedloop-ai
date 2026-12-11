import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type AppListener = (...args: unknown[]) => void;

const harness = vi.hoisted(() => ({
  listeners: new Map<string, AppListener[]>(),
  exitCodes: [] as number[],
  setPaths: [] as [string, string][],
  aboutNames: [] as string[],
  nativeErrors: [] as [string, string][],
  crashDialogs: [] as [string, string][],
  logLines: [] as [string, string, string][],
  fatalExits: 0,
  migrations: 0,
  constructOptions: [] as unknown[],
  constructError: null as unknown,
  bootError: null as unknown,
  golden: null as null | { corpusDir: string; userDataDir: string },
  goldenError: null as unknown,
  migrationError: null as unknown,
}));

vi.mock("electron", () => {
  const app = {
    isPackaged: false,
    setName: () => undefined,
    getName: () => "Closedloop",
    getVersion: () => "0.0.0-test",
    setAppUserModelId: () => undefined,
    commandLine: { appendSwitch: () => undefined },
    requestSingleInstanceLock: () => true,
    getPath: (name: string) => `/profile/${name}`,
    setPath: (name: string, value: string) => {
      harness.setPaths.push([name, value]);
    },
    setAboutPanelOptions: (options: { applicationName: string }) => {
      harness.aboutNames.push(options.applicationName);
    },
    setAsDefaultProtocolClient: () => true,
    isReady: () => false,
    whenReady: () => Promise.resolve(),
    on: (event: string, listener: AppListener) => {
      const list = harness.listeners.get(event) ?? [];
      list.push(listener);
      harness.listeners.set(event, list);
    },
    quit: () => undefined,
    exit: (code: number) => {
      harness.exitCodes.push(code);
    },
  };
  return {
    app,
    dialog: { showErrorBox: () => undefined },
    nativeTheme: { themeSource: "system" },
    protocol: { registerSchemesAsPrivileged: () => undefined },
    session: { defaultSession: {} },
    default: { app },
  };
});
vi.mock("../src/main/app.js", () => ({
  DesktopApplication: class {
    constructor(options: unknown) {
      if (harness.constructError !== null) {
        throw harness.constructError;
      }
      harness.constructOptions.push(options);
    }
    boot(): Promise<void> {
      return harness.bootError === null
        ? Promise.resolve()
        : Promise.reject(harness.bootError);
    }
  },
}));
vi.mock("../src/main/lifecycle/desktop-instance-lock-gate.js", () => ({
  acquireDesktopInstanceLock: () => ({ proceed: true, lock: null }),
}));
vi.mock("../src/main/settings/golden-mode.js", () => ({
  resolveGoldenModeConfig: () => {
    if (harness.goldenError !== null) {
      throw harness.goldenError;
    }
    return harness.golden;
  },
}));
vi.mock("../src/main/lifecycle/userdata-migration.js", () => ({
  migrateLegacyUserDataDirectory: () => {
    harness.migrations += 1;
    if (harness.migrationError !== null) {
      throw harness.migrationError;
    }
  },
}));
vi.mock("../src/main/lifecycle/native-error-box.js", () => ({
  showNativeErrorBox: (title: string, message: string) => {
    harness.nativeErrors.push([title, message]);
  },
}));
vi.mock("../src/main/lifecycle/fatal-exit-notice.js", () => ({
  notifyFatalExit: () => {
    harness.fatalExits += 1;
  },
}));
vi.mock("../src/main/lifecycle/error-handlers.js", () => ({
  handleUncaughtException: () => Promise.resolve(),
  handleUnhandledRejection: () => Promise.resolve(),
  showStartupCrashDialog: (title: string, message: string) => {
    harness.crashDialogs.push([title, message]);
  },
}));
vi.mock("../src/main/logging/gateway-logger.js", () => {
  const record =
    (level: string) =>
    (scope: string, message: string): void => {
      harness.logLines.push([level, scope, message]);
    };
  return {
    ConsoleChannel: { Stdout: "stdout", Stderr: "stderr" },
    installConsoleStreamErrorGuard: () => undefined,
    gatewayLog: {
      info: record("info"),
      warn: record("warn"),
      error: record("error"),
    },
  };
});
vi.mock("../src/main/logging/persistent-log.js", () => ({
  getMainLogFilePath: () => "/profile/main.log",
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
vi.mock("../src/main/settings/content-security-policy.js", () => ({
  installAppContentSecurityPolicy: () => undefined,
}));

const { run } = await import("../src/main/startup.js");

let uncaughtBefore: NodeJS.UncaughtExceptionListener[];
let rejectionBefore: NodeJS.UnhandledRejectionListener[];

beforeEach(() => {
  harness.listeners.clear();
  harness.exitCodes = [];
  harness.setPaths = [];
  harness.aboutNames = [];
  harness.nativeErrors = [];
  harness.crashDialogs = [];
  harness.logLines = [];
  harness.fatalExits = 0;
  harness.migrations = 0;
  harness.constructOptions = [];
  harness.constructError = null;
  harness.bootError = null;
  harness.golden = null;
  harness.goldenError = null;
  harness.migrationError = null;
  uncaughtBefore = process.listeners("uncaughtException");
  rejectionBefore = process.listeners("unhandledRejection");
});

afterEach(() => {
  for (const listener of process.listeners("uncaughtException")) {
    if (!uncaughtBefore.includes(listener)) {
      process.off("uncaughtException", listener);
    }
  }
  for (const listener of process.listeners("unhandledRejection")) {
    if (!rejectionBefore.includes(listener)) {
      process.off("unhandledRejection", listener);
    }
  }
});

function linesAt(level: string, scope: string): string[] {
  return harness.logLines
    .filter(([l, s]) => l === level && s === scope)
    .map(([, , message]) => message);
}

async function fireReady(): Promise<void> {
  for (const listener of harness.listeners.get("ready") ?? []) {
    listener();
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe("golden mode", () => {
  it("an invalid golden config shows the error box and exits 1 before construction", () => {
    harness.goldenError = new Error("corpus dir missing");
    run();
    expect(harness.nativeErrors).toEqual([
      ["Closedloop golden mode configuration error", "corpus dir missing"],
    ]);
    expect(harness.exitCodes).toEqual([1]);
    expect(harness.constructOptions).toEqual([]);
  });

  it("a non-Error golden throw uses the fallback message", () => {
    harness.goldenError = "bad";
    run();
    expect(harness.nativeErrors).toEqual([
      [
        "Closedloop golden mode configuration error",
        "invalid golden mode config",
      ],
    ]);
  });

  it("a golden config redirects userData, skips migration, and names the build", () => {
    const golden = { corpusDir: "/corpus", userDataDir: "/golden" };
    harness.golden = golden;
    run();
    expect(harness.setPaths).toEqual([["userData", "/golden"]]);
    expect(harness.migrations).toBe(0);
    expect(harness.aboutNames).toEqual(["Closedloop (GOLDEN)"]);
    expect(harness.constructOptions).toEqual([{ golden }]);
  });

  it("a normal launch migrates, keeps userData, and constructs without options", () => {
    run();
    expect(harness.setPaths).toEqual([]);
    expect(harness.migrations).toBe(1);
    expect(harness.aboutNames).toEqual(["Closedloop"]);
    expect(harness.constructOptions).toEqual([undefined]);
  });
});

describe("legacy userData migration failure", () => {
  it("logs an Error's message and keeps starting", () => {
    harness.migrationError = new Error("EXDEV");
    run();
    expect(linesAt("warn", "userdata-migration")).toEqual([
      "userData migration failed: EXDEV",
    ]);
    expect(harness.constructOptions).toHaveLength(1);
    expect(harness.exitCodes).toEqual([]);
  });

  it("logs the fallback for a non-Error throw", () => {
    harness.migrationError = 42;
    run();
    expect(linesAt("warn", "userdata-migration")).toEqual([
      "userData migration failed: unknown migration error",
    ]);
  });
});

describe("application construction failure", () => {
  it("logs, notifies fatal exit, shows the crash dialog, and exits 1", () => {
    harness.constructError = new Error("ctor blew up");
    run();
    expect(linesAt("error", "startup")).toEqual([
      "desktop initialization failed: ctor blew up",
    ]);
    expect(harness.fatalExits).toBe(1);
    expect(harness.crashDialogs).toEqual([
      ["Closedloop failed to initialize", "ctor blew up"],
    ]);
    expect(harness.exitCodes).toEqual([1]);
    expect(harness.listeners.has("ready")).toBe(false);
  });

  it("uses the fallback message for a non-Error throw", () => {
    harness.constructError = { reason: "x" };
    run();
    expect(harness.crashDialogs).toEqual([
      ["Closedloop failed to initialize", "unknown initialization error"],
    ]);
  });
});

describe("boot failure after ready", () => {
  it("logs, notifies fatal exit, shows the crash dialog, and exits 1", async () => {
    harness.bootError = new Error("db-host refused");
    run();
    expect(harness.exitCodes).toEqual([]);
    await fireReady();
    expect(linesAt("error", "startup")).toEqual([
      "desktop boot failed: db-host refused",
    ]);
    expect(harness.fatalExits).toBe(1);
    expect(harness.crashDialogs).toEqual([
      ["Closedloop failed to start", "db-host refused"],
    ]);
    expect(harness.exitCodes).toEqual([1]);
  });

  it("uses the fallback message for a non-Error rejection", async () => {
    harness.bootError = "nope";
    run();
    await fireReady();
    expect(harness.crashDialogs).toEqual([
      ["Closedloop failed to start", "unknown startup error"],
    ]);
  });

  it("a clean boot exits nothing", async () => {
    run();
    await fireReady();
    expect(harness.exitCodes).toEqual([]);
    expect(harness.crashDialogs).toEqual([]);
  });
});
