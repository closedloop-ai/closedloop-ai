import { ConnectionState } from "@repo/observability/telemetry/metrics";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type NextFn = (err?: Error) => void;
type SocketMiddlewareFn = (socket: MockSocket, next: NextFn) => void;
type ConnectionHandlerFn = (socket: MockSocket) => void;
type SocketEventHandler = (...args: unknown[]) => void;

type MockSocket = {
  id: string;
  connected: boolean;
  data: Record<string, unknown>;
  handshake: {
    auth: Record<string, string>;
    headers: Record<string, string>;
  };
  conn: { transport: { name: string } };
  on: ReturnType<typeof vi.fn>;
  emit: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  _handlers: Map<string, SocketEventHandler>;
  _trigger: (event: string, ...args: unknown[]) => void;
};

function makeMockSocket(id: string, apiKey = "test-api-key"): MockSocket {
  const handlers = new Map<string, SocketEventHandler>();
  const socket: MockSocket = {
    id,
    connected: true,
    data: {},
    handshake: {
      auth: { apiKey },
      headers: {},
    },
    conn: { transport: { name: "websocket" } },
    on: vi.fn((event: string, handler: SocketEventHandler) => {
      handlers.set(event, handler);
    }),
    emit: vi.fn(),
    disconnect: vi.fn(),
    _handlers: handlers,
    _trigger: (event: string, ...args: unknown[]) => {
      const handler = handlers.get(event);
      if (handler) {
        handler(...args);
      }
    },
  };
  return socket;
}

let capturedMiddleware: SocketMiddlewareFn | null = null;
let capturedConnectionHandler: ConnectionHandlerFn | null = null;

vi.mock("socket.io", () => {
  const mockNamespace = {
    use: vi.fn((fn: SocketMiddlewareFn) => {
      capturedMiddleware = fn;
    }),
    on: vi.fn((event: string, fn: ConnectionHandlerFn) => {
      if (event === "connection") {
        capturedConnectionHandler = fn;
      }
    }),
  };
  return {
    Server: class MockServer {
      engine = { on: vi.fn() };
      of() {
        return mockNamespace;
      }

      close() {
        return Promise.resolve();
      }
    },
  };
});

vi.mock("node:http", async () => {
  const { createMockHttpServerFactory } = await import("./http-server-mock.js");
  return { createServer: vi.fn(createMockHttpServerFactory()) };
});

const {
  mockEmitProtocolMetric,
  mockFlushLogsWithDeadline,
  mockLogFlush,
  mockLogWarn,
} = vi.hoisted(() => ({
  mockEmitProtocolMetric: vi.fn(),
  mockFlushLogsWithDeadline: vi.fn().mockResolvedValue(undefined),
  mockLogFlush: vi.fn().mockResolvedValue(undefined),
  mockLogWarn: vi.fn(),
}));

vi.mock("@repo/observability/telemetry/metrics", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@repo/observability/telemetry/metrics")
    >();
  return {
    ...actual,
    emitProtocolMetric: mockEmitProtocolMetric,
  };
});

vi.mock("@repo/observability/log", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@repo/observability/log")>();
  return {
    ...actual,
    log: {
      ...(actual.log as object),
      flush: mockLogFlush,
      warn: mockLogWarn,
    },
  };
});

vi.mock("@repo/observability/shutdown", () => ({
  flushLogsWithDeadline: mockFlushLogsWithDeadline,
}));

const TEST_SECRET = "test-internal-secret-ce";
const TEST_ORG_ID = "org-abc";
const TEST_USER_ID = "user-xyz";
const TEST_TARGET_ID = "target-001";

beforeEach(async () => {
  process.env.INTERNAL_API_SECRET = TEST_SECRET;
  process.env.RELAY_PORT = "20500";
  process.env.CLOSEDLOOP_API_URL = "http://127.0.0.1:19878";
  process.env.HEARTBEAT_DEGRADED_THRESHOLD_MS = "60000";

  vi.resetModules();
  mockEmitProtocolMetric.mockReset();
  mockFlushLogsWithDeadline.mockReset().mockResolvedValue(undefined);
  mockLogFlush.mockReset().mockResolvedValue(undefined);
  mockLogWarn.mockReset();
  capturedMiddleware = null;
  capturedConnectionHandler = null;
  await import("../index");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function authenticateSocket(socket: MockSocket): Promise<void> {
  if (!capturedMiddleware) {
    throw new Error("Middleware not captured — module may not have loaded");
  }

  globalThis.fetch = vi.fn().mockResolvedValueOnce({
    ok: true,
    status: 200,
    url: "http://127.0.0.1:19878/internal/api-keys/verify",
    text: () =>
      Promise.resolve(
        JSON.stringify({
          success: true,
          data: {
            organizationId: TEST_ORG_ID,
            userId: TEST_USER_ID,
            scopes: ["write"],
          },
        })
      ),
    headers: { get: () => "application/json" },
  } as unknown as Response);

  await new Promise<void>((resolve, reject) => {
    (capturedMiddleware as SocketMiddlewareFn)(socket, (err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

async function registerWorkerViaHello(
  socket: MockSocket,
  targetId: string,
  gatewaySessionId = "gw-session-001"
): Promise<string> {
  if (!capturedConnectionHandler) {
    throw new Error(
      "Connection handler not captured — module may not have loaded"
    );
  }

  capturedConnectionHandler(socket);

  globalThis.fetch = vi
    .fn()
    .mockResolvedValueOnce(socketEventApiResponse(targetId, gatewaySessionId));

  socket._trigger("desktop.hello", { targetId });

  await vi.advanceTimersByTimeAsync(0);

  return gatewaySessionId;
}

function socketEventApiResponse(
  targetId?: string,
  gatewaySessionId?: string
): Response {
  return {
    ok: true,
    status: 200,
    url: "http://127.0.0.1:19878/internal/relay/socket-event",
    text: () =>
      Promise.resolve(JSON.stringify({ emit: [], targetId, gatewaySessionId })),
    headers: { get: () => "application/json" },
  } as unknown as Response;
}

describe("auth middleware", () => {
  it("sets socket.data.auth with organizationId and userId on successful auth", async () => {
    const socket = makeMockSocket("socket-auth-1");

    await authenticateSocket(socket);

    expect(socket.data.auth).toEqual({
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
    });
  });

  it("forwards desktop PoP handshake headers unchanged to API validation", async () => {
    if (!capturedMiddleware) {
      throw new Error("Middleware not captured — module may not have loaded");
    }

    const socket = makeMockSocket("socket-auth-pop");
    socket.handshake.headers = {
      "x-desktop-gateway-id": "gateway-123",
      "x-desktop-timestamp": "1800000000",
      "x-desktop-signature": "signature_base64url",
    };
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      url: "http://127.0.0.1:19878/internal/api-keys/verify",
      text: () =>
        Promise.resolve(
          JSON.stringify({
            success: true,
            data: {
              organizationId: TEST_ORG_ID,
              userId: TEST_USER_ID,
              scopes: ["write"],
            },
          })
        ),
      headers: { get: () => "application/json" },
    } as unknown as Response);

    await new Promise<void>((resolve, reject) => {
      (capturedMiddleware as SocketMiddlewareFn)(socket, (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });

    const fetchCall = (
      globalThis.fetch as unknown as {
        mock: { calls: [string, RequestInit][] };
      }
    ).mock.calls[0];
    const headers = fetchCall[1].headers as Record<string, string>;
    const body = JSON.parse(String(fetchCall[1].body));

    expect(headers["X-Desktop-Gateway-Id"]).toBe("gateway-123");
    expect(headers["X-Desktop-Timestamp"]).toBe("1800000000");
    expect(headers["X-Desktop-Signature"]).toBe("signature_base64url");
    expect(body.desktopPopRequired).toBe(true);
  });
});

describe("connection handler", () => {
  it("registers event listeners on the socket when connection handler is invoked", () => {
    if (!capturedConnectionHandler) {
      throw new Error(
        "Connection handler not captured — module may not have loaded"
      );
    }

    const socket = makeMockSocket("socket-conn-1");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    capturedConnectionHandler(socket);

    expect(socket.on).toHaveBeenCalled();
    const registeredEvents = (
      socket.on as ReturnType<typeof vi.fn>
    ).mock.calls.map((call: unknown[]) => call[0]);
    expect(registeredEvents).toContain("disconnect");
  });

  it("registers a worker after desktop.hello", async () => {
    vi.useFakeTimers();

    const socket = makeMockSocket("socket-hello-1");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    await registerWorkerViaHello(socket, TEST_TARGET_ID);

    expect(globalThis.fetch).toHaveBeenCalled();

    const stateCountCalls = mockEmitProtocolMetric.mock.calls.filter(
      (call) =>
        (call[0] as { metric: string }).metric === "connection_state_count"
    );
    expect(stateCountCalls).toHaveLength(1);
    expect(stateCountCalls[0][0]).toMatchObject({
      metric: "connection_state_count",
      state: ConnectionState.Online,
      count: 1,
    });
  });
});

describe("T-3.4: first registration emits online", () => {
  it("emits connection_state_count with state online when a worker registers for the first time", async () => {
    vi.useFakeTimers();

    const socket = makeMockSocket("socket-t34-1");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    await registerWorkerViaHello(socket, "ct_first_reg");

    const stateCountCalls = mockEmitProtocolMetric.mock.calls.filter(
      (call) =>
        (call[0] as { metric: string }).metric === "connection_state_count"
    );

    expect(stateCountCalls).toHaveLength(1);
    expect(stateCountCalls[0][0]).toMatchObject({
      metric: "connection_state_count",
      state: ConnectionState.Online,
      count: 1,
    });
  });
});

describe("T-3.5: takeover emits disconnected + online pair", () => {
  it("emits online for socket-1, then disconnected for socket-1, then online for socket-2", async () => {
    vi.useFakeTimers();

    const socket1 = makeMockSocket("socket-t35-1");
    socket1.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    const gwSession1 = await registerWorkerViaHello(
      socket1,
      "ct_takeover",
      "gw-session-t35-1"
    );

    const socket2 = makeMockSocket("socket-t35-2");
    socket2.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    await registerWorkerViaHello(socket2, "ct_takeover", "gw-session-t35-2");

    const stateCountCalls = mockEmitProtocolMetric.mock.calls.filter(
      (call) =>
        (call[0] as { metric: string }).metric === "connection_state_count"
    );

    expect(stateCountCalls).toHaveLength(3);
    expect(stateCountCalls[0][0]).toMatchObject({
      metric: "connection_state_count",
      state: ConnectionState.Online,
      count: 1,
    });
    expect(stateCountCalls[1][0]).toMatchObject({
      metric: "connection_state_count",
      state: ConnectionState.Disconnected,
      count: 1,
      gatewaySessionId: gwSession1,
    });
    expect(stateCountCalls[2][0]).toMatchObject({
      metric: "connection_state_count",
      state: ConnectionState.Online,
      count: 1,
    });
  });
});

describe("T-3.6: degraded fires after timer", () => {
  it("emits degraded after heartbeat fails and degraded threshold elapses", async () => {
    vi.useFakeTimers();

    const socket = makeMockSocket("socket-t36-1");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    if (!capturedConnectionHandler) {
      throw new Error("Connection handler not captured");
    }
    capturedConnectionHandler(socket);

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        socketEventApiResponse("ct_degraded", "gw-session-t36")
      )
      .mockRejectedValue(new Error("Heartbeat network error"));

    socket._trigger("desktop.hello", { targetId: "ct_degraded" });

    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(90_000);

    const stateCountCalls = mockEmitProtocolMetric.mock.calls.filter(
      (call) =>
        (call[0] as { metric: string }).metric === "connection_state_count"
    );

    const degradedCalls = stateCountCalls.filter(
      (call) =>
        (call[0] as { state: string }).state === ConnectionState.Degraded
    );

    expect(degradedCalls).toHaveLength(1);
    expect(degradedCalls[0][0]).toMatchObject({
      metric: "connection_state_count",
      state: ConnectionState.Degraded,
      count: 1,
    });
  });
});

describe("T-3.7: online recovery from degraded", () => {
  it("emits online, then degraded, then online recovery", async () => {
    vi.useFakeTimers();

    const socket = makeMockSocket("socket-t37-1");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    if (!capturedConnectionHandler) {
      throw new Error("Connection handler not captured");
    }
    capturedConnectionHandler(socket);

    const heartbeatSuccessResponse = () =>
      Promise.resolve(socketEventApiResponse("ct_recovery", "gw-session-t37"));

    globalThis.fetch = vi
      .fn()
      .mockImplementationOnce(heartbeatSuccessResponse)
      .mockRejectedValueOnce(new Error("Heartbeat fail 1"))
      .mockRejectedValueOnce(new Error("Heartbeat fail 2"))
      .mockRejectedValueOnce(new Error("Heartbeat fail 3"))
      .mockImplementation(heartbeatSuccessResponse);

    socket._trigger("desktop.hello", { targetId: "ct_recovery" });
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(30_000);

    await vi.advanceTimersByTimeAsync(30_000);

    await vi.advanceTimersByTimeAsync(30_000);

    await vi.advanceTimersByTimeAsync(30_000);

    await vi.advanceTimersByTimeAsync(0);

    const stateCountCalls = mockEmitProtocolMetric.mock.calls.filter(
      (call) =>
        (call[0] as { metric: string }).metric === "connection_state_count"
    );

    const onlineCalls = stateCountCalls.filter(
      (call) => (call[0] as { state: string }).state === ConnectionState.Online
    );
    const degradedCalls = stateCountCalls.filter(
      (call) =>
        (call[0] as { state: string }).state === ConnectionState.Degraded
    );

    expect(onlineCalls).toHaveLength(2);
    expect(degradedCalls).toHaveLength(1);

    const allStateCalls = stateCountCalls.map(
      (call) => (call[0] as { state: string }).state
    );
    expect(allStateCalls).toEqual([
      ConnectionState.Online,
      ConnectionState.Degraded,
      ConnectionState.Online,
    ]);
  });
});

describe("T-3.8: no recovery online when wasDegraded was never set", () => {
  it("does not emit a second online when heartbeat failure is below degraded threshold", async () => {
    vi.useFakeTimers();

    const socket = makeMockSocket("socket-t38-1");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    if (!capturedConnectionHandler) {
      throw new Error("Connection handler not captured");
    }
    capturedConnectionHandler(socket);

    const heartbeatSuccessResponse = () =>
      Promise.resolve(
        socketEventApiResponse("ct_no_recovery", "gw-session-t38")
      );

    globalThis.fetch = vi
      .fn()
      .mockImplementationOnce(heartbeatSuccessResponse)
      .mockRejectedValueOnce(new Error("Short heartbeat fail"))
      .mockImplementation(heartbeatSuccessResponse);

    socket._trigger("desktop.hello", { targetId: "ct_no_recovery" });
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(30_000);

    await vi.advanceTimersByTimeAsync(10_000);

    await vi.advanceTimersByTimeAsync(20_000);

    const stateCountCalls = mockEmitProtocolMetric.mock.calls.filter(
      (call) =>
        (call[0] as { metric: string }).metric === "connection_state_count"
    );

    const onlineCalls = stateCountCalls.filter(
      (call) => (call[0] as { state: string }).state === ConnectionState.Online
    );

    expect(onlineCalls).toHaveLength(1);
  });
});

describe("T-3.9: disconnected on socket close", () => {
  it("(a) online → disconnected: emits exactly one disconnected when socket closes", async () => {
    vi.useFakeTimers();

    const socket = makeMockSocket("socket-t39a-1");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    await registerWorkerViaHello(socket, "ct_disc_online");

    mockEmitProtocolMetric.mockClear();

    socket._trigger("disconnect", "transport close");

    const stateCountCalls = mockEmitProtocolMetric.mock.calls.filter(
      (call) =>
        (call[0] as { metric: string }).metric === "connection_state_count"
    );

    const disconnectedCalls = stateCountCalls.filter(
      (call) =>
        (call[0] as { state: string }).state === ConnectionState.Disconnected
    );

    expect(disconnectedCalls).toHaveLength(1);
  });

  it("(b) degraded → disconnected: emits exactly one disconnected when degraded socket closes", async () => {
    vi.useFakeTimers();

    const socket = makeMockSocket("socket-t39b-1");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    if (!capturedConnectionHandler) {
      throw new Error("Connection handler not captured");
    }
    capturedConnectionHandler(socket);

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        socketEventApiResponse("ct_disc_degraded", "gw-session-t39b")
      )
      .mockRejectedValue(new Error("Heartbeat fail"));

    socket._trigger("desktop.hello", { targetId: "ct_disc_degraded" });
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(90_000);

    mockEmitProtocolMetric.mockClear();

    socket._trigger("disconnect", "transport close");

    const stateCountCalls = mockEmitProtocolMetric.mock.calls.filter(
      (call) =>
        (call[0] as { metric: string }).metric === "connection_state_count"
    );

    const disconnectedCalls = stateCountCalls.filter(
      (call) =>
        (call[0] as { state: string }).state === ConnectionState.Disconnected
    );

    expect(disconnectedCalls).toHaveLength(1);
  });
});

describe("T-3.10: reliability — emitter throws → handler doesn't reject", () => {
  it("handler completes without rejection when emitProtocolMetric throws", async () => {
    vi.useFakeTimers();

    mockEmitProtocolMetric.mockImplementation((metric: { metric: string }) => {
      if (metric.metric === "connection_state_count") {
        throw new Error("Metric emission failed");
      }
    });

    mockLogWarn.mockClear();

    const socket = makeMockSocket("socket-t310-1");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    if (!capturedConnectionHandler) {
      throw new Error("Connection handler not captured");
    }
    capturedConnectionHandler(socket);

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        socketEventApiResponse("ct_emitter_throws", "gw-session-t310")
      );

    let threw = false;
    try {
      socket._trigger("desktop.hello", { targetId: "ct_emitter_throws" });
      await vi.advanceTimersByTimeAsync(0);
    } catch {
      threw = true;
    }

    expect(threw).toBe(false);

    expect(mockLogWarn).toHaveBeenCalledWith(
      "ConnectionStateCountEmitFailed",
      expect.objectContaining({
        state: ConnectionState.Online,
      })
    );
  });

  it("disconnect handler completes without rejection when emitProtocolMetric throws", async () => {
    vi.useFakeTimers();

    const socket = makeMockSocket("socket-t310-2");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };

    await registerWorkerViaHello(socket, "ct_emitter_throws_disc");

    mockEmitProtocolMetric.mockImplementation((metric: { metric: string }) => {
      if (metric.metric === "connection_state_count") {
        throw new Error("Metric emission failed on disconnect");
      }
    });

    mockLogWarn.mockClear();

    let threw = false;
    try {
      socket._trigger("disconnect", "transport close");
    } catch {
      threw = true;
    }

    expect(threw).toBe(false);

    expect(mockLogWarn).toHaveBeenCalledWith(
      "ConnectionStateCountEmitFailed",
      expect.objectContaining({
        state: ConnectionState.Disconnected,
      })
    );
  });
});

describe("T-3.11: SIGTERM shutdown sweep", () => {
  it("emits disconnected for all workers, flushes log, and exits on SIGTERM", async () => {
    vi.useFakeTimers();

    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation(() => undefined as never);

    vi.resetModules();
    mockEmitProtocolMetric.mockReset();
    capturedMiddleware = null;
    capturedConnectionHandler = null;

    vi.stubEnv("NODE_ENV", "development");

    let freshModule: typeof import("../index") | undefined;

    try {
      freshModule = await import("../index");

      const s1 = makeMockSocket("socket-t311-s1");
      s1.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };
      await registerWorkerViaHello(s1, "ct_sigterm_fresh_1", "gw-sf311-1");

      const s2 = makeMockSocket("socket-t311-s2");
      s2.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };
      await registerWorkerViaHello(s2, "ct_sigterm_fresh_2", "gw-sf311-2");

      mockEmitProtocolMetric.mockClear();
      mockFlushLogsWithDeadline.mockClear();
      mockLogFlush.mockClear();

      expect(process.listenerCount("SIGTERM")).toBeGreaterThan(0);

      process.emit("SIGTERM");

      await vi.advanceTimersByTimeAsync(5100);

      const stateCountCalls = mockEmitProtocolMetric.mock.calls.filter(
        (call) =>
          (call[0] as { metric: string }).metric === "connection_state_count"
      );
      const disconnectedCalls = stateCountCalls.filter(
        (call) =>
          (call[0] as { state: string }).state === ConnectionState.Disconnected
      );

      expect(disconnectedCalls.length).toBeGreaterThanOrEqual(2);

      expect(mockFlushLogsWithDeadline).toHaveBeenCalledTimes(1);
      expect(mockLogFlush).not.toHaveBeenCalled();

      expect(exitSpy).toHaveBeenCalledWith(0);
    } finally {
      if (freshModule?.stopRelayServer) {
        try {
          vi.useRealTimers();
          await freshModule.stopRelayServer();
        } catch {}
      }
      vi.unstubAllEnvs();
      process.removeAllListeners("SIGTERM");
      process.removeAllListeners("SIGINT");
    }
  });

  it("still exits once when shutdown log flush rejects", async () => {
    const result = await runRelayShutdownWithFlushFailure(() =>
      Promise.reject(new Error("flush failed"))
    );

    expect(result.disconnectedCalls).toHaveLength(1);
    expect(mockFlushLogsWithDeadline).toHaveBeenCalledTimes(1);
    expect(result.exitSpy).toHaveBeenCalledTimes(1);
    expect(result.exitSpy).toHaveBeenCalledWith(0);
  });

  it("still exits once when shutdown log flush helper reaches its timeout", async () => {
    const result = await runRelayShutdownWithFlushFailure(
      () => new Promise<void>((resolve) => setTimeout(resolve, 5000))
    );

    expect(result.disconnectedCalls).toHaveLength(1);
    expect(mockFlushLogsWithDeadline).toHaveBeenCalledTimes(1);
    expect(result.exitSpy).toHaveBeenCalledTimes(1);
    expect(result.exitSpy).toHaveBeenCalledWith(0);
  });
});

async function runRelayShutdownWithFlushFailure(
  flushResult: () => Promise<void>
): Promise<{
  disconnectedCalls: unknown[][];
  exitSpy: ReturnType<typeof vi.spyOn>;
}> {
  vi.useFakeTimers();
  const exitSpy = vi
    .spyOn(process, "exit")
    .mockImplementation(() => undefined as never);

  vi.resetModules();
  mockEmitProtocolMetric.mockReset();
  capturedMiddleware = null;
  capturedConnectionHandler = null;
  mockFlushLogsWithDeadline.mockImplementationOnce(flushResult);

  vi.stubEnv("NODE_ENV", "development");

  let freshModule: typeof import("../index") | undefined;

  try {
    freshModule = await import("../index");

    const socket = makeMockSocket("socket-t311-failing-flush");
    socket.data.auth = { organizationId: TEST_ORG_ID, userId: TEST_USER_ID };
    await registerWorkerViaHello(socket, "ct_sigterm_failing_flush", "gw-fail");

    mockEmitProtocolMetric.mockClear();

    process.emit("SIGTERM");
    await vi.advanceTimersByTimeAsync(5100);

    const disconnectedCalls = mockEmitProtocolMetric.mock.calls.filter(
      (call) =>
        (call[0] as { metric: string; state?: string }).metric ===
          "connection_state_count" &&
        (call[0] as { state: string }).state === ConnectionState.Disconnected
    );

    return { disconnectedCalls, exitSpy };
  } finally {
    if (freshModule?.stopRelayServer) {
      try {
        vi.useRealTimers();
        await freshModule.stopRelayServer();
      } catch {}
    }
    vi.unstubAllEnvs();
    process.removeAllListeners("SIGTERM");
    process.removeAllListeners("SIGINT");
  }
}
