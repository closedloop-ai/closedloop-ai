import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ioCloseCallCount: 0,

  ioConstructorOptions: null as Record<string, unknown> | null,

  httpCreateServerCallCount: 0,

  mockRegisterKeylessTelemetryNamespace: vi.fn(),

  mockFlushLogsWithDeadline: vi.fn().mockResolvedValue(undefined),

  mockLogWarn: vi.fn(),
  mockLogInfo: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock("socket.io", () => ({
  Server: class MockServer {
    engine = { on: vi.fn() };
    constructor(_httpServer?: unknown, options?: Record<string, unknown>) {
      mocks.ioConstructorOptions = options ?? null;
    }
    of(_ns?: string) {
      return { use: vi.fn(), on: vi.fn() };
    }
    close() {
      mocks.ioCloseCallCount++;
      return Promise.resolve();
    }
  },
}));

vi.mock("node:http", async () => {
  const { createMockHttpServerFactory } = await import("./http-server-mock.js");
  const factory = createMockHttpServerFactory();
  return {
    createServer: vi.fn(() => {
      mocks.httpCreateServerCallCount++;
      return factory();
    }),
  };
});

vi.mock("../keyless-otlp-ingress.js", () => ({
  registerKeylessTelemetryNamespace: (...args: unknown[]) =>
    mocks.mockRegisterKeylessTelemetryNamespace(...args),
}));

vi.mock("@repo/observability/shutdown", () => ({
  flushLogsWithDeadline: (...args: unknown[]) =>
    mocks.mockFlushLogsWithDeadline(...args),
}));

vi.mock("@repo/observability/log", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@repo/observability/log")>();
  return {
    ...actual,
    log: {
      ...(actual.log as object),
      warn: (...args: unknown[]) => mocks.mockLogWarn(...args),
      info: (...args: unknown[]) => mocks.mockLogInfo(...args),
      error: (...args: unknown[]) => mocks.mockLogError(...args),
    },
  };
});

const VALID_ENV = {
  INTERNAL_API_SECRET: "lifecycle-test-secret",
  RELAY_PORT: "20510",
  CLOSEDLOOP_API_URL: "http://127.0.0.1:19880",
  HEARTBEAT_DEGRADED_THRESHOLD_MS: "60000",
};

function applyValidEnv(): void {
  for (const [k, v] of Object.entries(VALID_ENV)) {
    process.env[k] = v;
  }
}

function restoreEnv(snap: Record<string, string | undefined>): void {
  for (const key of Object.keys(process.env)) {
    if (!(key in snap)) {
      Reflect.deleteProperty(process.env, key);
    }
  }
  for (const [k, v] of Object.entries(snap)) {
    if (v === undefined) {
      Reflect.deleteProperty(process.env, k);
    } else {
      process.env[k] = v;
    }
  }
}

function resetAllMocks(): void {
  mocks.ioCloseCallCount = 0;
  mocks.httpCreateServerCallCount = 0;
  mocks.mockRegisterKeylessTelemetryNamespace.mockReset();
  mocks.mockFlushLogsWithDeadline.mockReset().mockResolvedValue(undefined);
  mocks.mockLogWarn.mockReset();
  mocks.mockLogInfo.mockReset();
  mocks.mockLogError.mockReset();
}

describe("startRelayServer — re-entrancy guard (L1617)", () => {
  let envSnap: Record<string, string | undefined>;

  beforeEach(() => {
    envSnap = { ...process.env };
    resetAllMocks();
    applyValidEnv();
  });

  afterEach(() => {
    restoreEnv(envSnap);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("stops the server exactly once after two startRelayServer calls (L1617 early-return arm)", async () => {
    vi.resetModules();
    const relayModule = await import("../index");

    await relayModule.startRelayServer();
    expect(mocks.httpCreateServerCallCount).toBe(1);

    await relayModule.startRelayServer();

    expect(mocks.httpCreateServerCallCount).toBe(1);
    expect(mocks.ioCloseCallCount).toBe(0);

    await relayModule.stopRelayServer();

    expect(mocks.ioCloseCallCount).toBe(1);
  });
});

describe("stopRelayServer — no-op when not started (L1644)", () => {
  let envSnap: Record<string, string | undefined>;

  beforeEach(() => {
    envSnap = { ...process.env };
    resetAllMocks();
    applyValidEnv();
  });

  afterEach(() => {
    restoreEnv(envSnap);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("resolves without calling io.close() when relay has never been started", async () => {
    vi.resetModules();
    const relayModule = await import("../index");

    await relayModule.stopRelayServer();

    expect(mocks.ioCloseCallCount).toBe(0);
  });
});

describe("handleShutdown", () => {
  let envSnap: Record<string, string | undefined>;

  beforeEach(() => {
    envSnap = { ...process.env };
    resetAllMocks();
  });

  afterEach(() => {
    process.removeAllListeners("SIGTERM");
    process.removeAllListeners("SIGINT");
    restoreEnv(envSnap);
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("calls process.exit(0) on SIGTERM", async () => {
    vi.useFakeTimers();
    vi.stubEnv("NODE_ENV", "development");
    applyValidEnv();

    let exitResolve!: (code: number | undefined) => void;
    const exitPromise = new Promise<number | undefined>((r) => {
      exitResolve = r;
    });
    vi.spyOn(process, "exit").mockImplementation(
      (code?: number | string | null) => {
        exitResolve(typeof code === "number" ? code : undefined);
        return undefined as never;
      }
    );

    vi.resetModules();
    await import("../index");
    await vi.advanceTimersByTimeAsync(0);

    process.emit("SIGTERM");

    const exitCode = await exitPromise;

    expect(exitCode).toBe(0);
  });
});

describe("retired RELAY_RUNTIME_MODE / REDIS_URL", () => {
  let envSnap: Record<string, string | undefined>;

  beforeEach(() => {
    envSnap = { ...process.env };
    resetAllMocks();
  });

  afterEach(() => {
    restoreEnv(envSnap);
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("starts and stops with both still set", async () => {
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("unexpected process.exit");
    });
    applyValidEnv();
    vi.stubEnv("RELAY_RUNTIME_MODE", "redis");
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:6379");

    vi.resetModules();
    const relayModule = await import("../index");
    await expect(relayModule.startRelayServer()).resolves.toBeUndefined();
    await relayModule.stopRelayServer();

    expect(exitSpy).not.toHaveBeenCalled();
    expect(mocks.ioCloseCallCount).toBe(1);
  });
});

describe("module-init env guards", () => {
  let envSnap: Record<string, string | undefined>;

  beforeEach(() => {
    envSnap = { ...process.env };
    resetAllMocks();
  });

  afterEach(() => {
    restoreEnv(envSnap);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("calls process.exit(1) for RELAY_PORT=0 (below range, L61)", async () => {
    const sentinel = new Error("exit-sentinel-port-zero");
    vi.spyOn(process, "exit").mockImplementation(() => {
      throw sentinel;
    });

    applyValidEnv();
    process.env.RELAY_PORT = "0";
    vi.resetModules();

    await expect(import("../index")).rejects.toBe(sentinel);
    expect(process.exit).toHaveBeenCalledWith(1);
  });

  it("calls process.exit(1) for RELAY_PORT=65536 (above range, L61)", async () => {
    const sentinel = new Error("exit-sentinel-port-overflow");
    vi.spyOn(process, "exit").mockImplementation(() => {
      throw sentinel;
    });

    applyValidEnv();
    process.env.RELAY_PORT = "65536";
    vi.resetModules();

    await expect(import("../index")).rejects.toBe(sentinel);
    expect(process.exit).toHaveBeenCalledWith(1);
  });

  it("calls process.exit(1) for RELAY_PORT=abc (non-numeric, L61)", async () => {
    const sentinel = new Error("exit-sentinel-port-nan");
    vi.spyOn(process, "exit").mockImplementation(() => {
      throw sentinel;
    });

    applyValidEnv();
    process.env.RELAY_PORT = "abc";
    vi.resetModules();

    await expect(import("../index")).rejects.toBe(sentinel);
    expect(process.exit).toHaveBeenCalledWith(1);
  });

  it("warns and defaults HEARTBEAT_DEGRADED_THRESHOLD_MS to 60000 when the value is empty", async () => {
    applyValidEnv();
    process.env.HEARTBEAT_DEGRADED_THRESHOLD_MS = "";
    vi.resetModules();

    await import("../index");

    expect(mocks.mockLogWarn).toHaveBeenCalledWith(
      "Invalid HEARTBEAT_DEGRADED_THRESHOLD_MS, defaulting to 60000",
      { value: "" }
    );
  });

  it("warns and defaults HEARTBEAT_DEGRADED_THRESHOLD_MS to 60000 when the value is non-numeric", async () => {
    applyValidEnv();
    process.env.HEARTBEAT_DEGRADED_THRESHOLD_MS = "abc";
    vi.resetModules();

    await import("../index");

    expect(mocks.mockLogWarn).toHaveBeenCalledWith(
      "Invalid HEARTBEAT_DEGRADED_THRESHOLD_MS, defaulting to 60000",
      { value: "abc" }
    );
  });

  it("accepts a valid HEARTBEAT_DEGRADED_THRESHOLD_MS without warning", async () => {
    applyValidEnv();
    process.env.HEARTBEAT_DEGRADED_THRESHOLD_MS = "45000";
    vi.resetModules();

    await import("../index");

    const warnedAboutThreshold = mocks.mockLogWarn.mock.calls.some(
      ([message]: unknown[]) =>
        typeof message === "string" &&
        message.includes("HEARTBEAT_DEGRADED_THRESHOLD_MS")
    );
    expect(warnedAboutThreshold).toBe(false);
  });

  it("calls process.exit(1) when INTERNAL_API_SECRET is missing (L120-L123)", async () => {
    const sentinel = new Error("exit-sentinel-no-secret");
    vi.spyOn(process, "exit").mockImplementation(() => {
      throw sentinel;
    });

    applyValidEnv();
    Reflect.deleteProperty(process.env, "INTERNAL_API_SECRET");
    vi.resetModules();

    await expect(import("../index")).rejects.toBe(sentinel);
    expect(process.exit).toHaveBeenCalledWith(1);
  });

  it("calls process.exit(1) when CLOSEDLOOP_API_URL is missing (L125-L128)", async () => {
    const sentinel = new Error("exit-sentinel-no-apiurl");
    vi.spyOn(process, "exit").mockImplementation(() => {
      throw sentinel;
    });

    applyValidEnv();
    Reflect.deleteProperty(process.env, "CLOSEDLOOP_API_URL");
    vi.resetModules();

    await expect(import("../index")).rejects.toBe(sentinel);
    expect(process.exit).toHaveBeenCalledWith(1);
  });
});

describe("parseOptionalBoundedEnvInt (L751/L755)", () => {
  let envSnap: Record<string, string | undefined>;

  beforeEach(() => {
    envSnap = { ...process.env };
    resetAllMocks();
  });

  afterEach(() => {
    restoreEnv(envSnap);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("passes undefined when RELAY_OTLP_MAX_INFLIGHT_EXPORTS is unset (L753 unset arm)", async () => {
    applyValidEnv();
    Reflect.deleteProperty(process.env, "RELAY_OTLP_MAX_INFLIGHT_EXPORTS");
    vi.resetModules();

    await import("../index");

    expect(mocks.mockRegisterKeylessTelemetryNamespace).toHaveBeenCalledOnce();
    const [, opts] = mocks.mockRegisterKeylessTelemetryNamespace.mock
      .calls[0] as [unknown, { maxInflightExports?: number }];
    expect(opts.maxInflightExports).toBeUndefined();
  });

  it("warns and passes undefined when RELAY_OTLP_MAX_INFLIGHT_EXPORTS is not a valid integer (L755 invalid arm)", async () => {
    applyValidEnv();
    process.env.RELAY_OTLP_MAX_INFLIGHT_EXPORTS = "three";
    vi.resetModules();

    await import("../index");

    expect(mocks.mockLogWarn).toHaveBeenCalledWith(
      expect.stringContaining("Invalid RELAY_OTLP_MAX_INFLIGHT_EXPORTS"),
      expect.anything()
    );
    const [, opts] = mocks.mockRegisterKeylessTelemetryNamespace.mock
      .calls[0] as [unknown, { maxInflightExports?: number }];
    expect(opts.maxInflightExports).toBeUndefined();
  });

  it("passes the parsed integer when RELAY_OTLP_MAX_INFLIGHT_EXPORTS is a valid bounded value (L758 valid arm)", async () => {
    applyValidEnv();
    process.env.RELAY_OTLP_MAX_INFLIGHT_EXPORTS = "7";
    vi.resetModules();

    await import("../index");

    const [, opts] = mocks.mockRegisterKeylessTelemetryNamespace.mock
      .calls[0] as [unknown, { maxInflightExports?: number }];
    expect(opts.maxInflightExports).toBe(7);
  });
});

describe("socket.io ping policy (ISS-8698)", () => {
  let envSnap: Record<string, string | undefined>;

  beforeEach(() => {
    envSnap = { ...process.env };
    resetAllMocks();
    applyValidEnv();
    Reflect.deleteProperty(process.env, "RELAY_PING_TIMEOUT_MS");
  });

  afterEach(() => {
    restoreEnv(envSnap);
    vi.restoreAllMocks();
  });

  it("hands the relay Server 25s/60s ping options, not socket.io's 25s/20s defaults", async () => {
    vi.resetModules();
    mocks.ioConstructorOptions = null;
    await import("../index");

    const options = mocks.ioConstructorOptions;
    expect(options).not.toBeNull();
    expect(options?.pingInterval).toBe(25_000);
    expect(options?.pingTimeout).toBe(60_000);
  });

  it("lets RELAY_PING_TIMEOUT_MS raise the pong deadline without a relay build", async () => {
    process.env.RELAY_PING_TIMEOUT_MS = "90000";
    vi.resetModules();

    const { PING_TIMEOUT_MS } = await import("../socket-server.js");

    expect(PING_TIMEOUT_MS).toBe(90_000);
  });

  it("raises a RELAY_PING_TIMEOUT_MS under two ping intervals to the floor, and says so", async () => {
    process.env.RELAY_PING_TIMEOUT_MS = "30000";
    vi.resetModules();

    const { PING_TIMEOUT_MS } = await import("../socket-server.js");

    expect(PING_TIMEOUT_MS).toBe(50_000);
    expect(mocks.mockLogWarn).toHaveBeenCalledWith(
      expect.stringContaining("RELAY_PING_TIMEOUT_MS"),
      expect.objectContaining({ value: "30000" })
    );
  });
});
