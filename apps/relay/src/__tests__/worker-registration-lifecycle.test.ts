import { ConnectionState } from "@repo/observability/telemetry/metrics";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  createGatewayHarness,
  type MockRelaySocket,
} from "./gateway-harness.js";
import { createWorkerLifecycleFetchFixtures } from "./worker-lifecycle-fetch-fixtures.js";

const mockEmitProtocolMetric = vi.hoisted(() => vi.fn());

vi.mock("@repo/observability/telemetry/metrics", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@repo/observability/telemetry/metrics")
    >();
  return { ...actual, emitProtocolMetric: mockEmitProtocolMetric };
});

const socketIoMocks = vi.hoisted(() => ({
  namespace: { use: vi.fn(), on: vi.fn() },
}));

vi.mock("socket.io", () => ({
  Server: class {
    engine = { on: vi.fn() };
    of(ns?: string) {
      if (ns === "/desktop-gateway") {
        return socketIoMocks.namespace;
      }
      return { use() {}, on() {} };
    }
    close() {
      return Promise.resolve();
    }
  },
}));

vi.mock("node:http", async () => {
  const { createMockHttpServerFactory } = await import("./http-server-mock.js");
  return { createServer: vi.fn(createMockHttpServerFactory()) };
});

const ORIGINAL_ENV = { ...process.env };
const TEST_API_URL = "http://127.0.0.1:19878";

const harness = createGatewayHarness(socketIoMocks.namespace);

beforeAll(async () => {
  process.env.INTERNAL_API_SECRET = "test-secret-wrl";
  process.env.RELAY_PORT = "20501";
  process.env.CLOSEDLOOP_API_URL = TEST_API_URL;
  process.env.HEARTBEAT_DEGRADED_THRESHOLD_MS = "60000";
  await import("../index");
});

afterAll(() => {
  process.env = { ...ORIGINAL_ENV };
});

afterEach(async () => {
  vi.useRealTimers();
  await harness.cleanupRegisteredSockets();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  mockEmitProtocolMetric.mockReset();
});

const { makeOkResponse, registerSocket, stubSmartFetch } =
  createWorkerLifecycleFetchFixtures(TEST_API_URL, harness);

async function rehello(
  socket: MockRelaySocket,
  targetId: string
): Promise<void> {
  const helloHandler = socket.handlers.get("desktop.hello");
  if (!helloHandler) {
    throw new Error("Expected desktop.hello handler to be registered");
  }
  await helloHandler({ targetId, pluginVersion: "test" });
}

describe("cleanupOldWorker — same socket re-hello'ing under different targetId", () => {
  it("completes cleanly when socket has no previous target (first hello)", async () => {
    const socket = harness.createMockRelaySocket("sock-no-old-target");
    mockEmitProtocolMetric.mockClear();
    await registerSocket(socket, "target-no-old");

    const onlineCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) => (c[0] as { metric: string }).metric === "connection_state_count"
    );
    expect(onlineCalls).toHaveLength(1);
    expect(onlineCalls[0][0]).toMatchObject({
      state: ConnectionState.Online,
      computeTargetId: "target-no-old",
    });
  });

  it("completes cleanly when socket re-hello's for the same target (oldTargetId === newTargetId)", async () => {
    const socket = harness.createMockRelaySocket("sock-same-target-rehello");
    await registerSocket(socket, "target-same-t");
    mockEmitProtocolMetric.mockClear();

    await rehello(socket, "target-same-t");

    const disconnCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) =>
        (c[0] as { metric: string; state?: string }).metric ===
          "connection_state_count" &&
        (c[0] as { state: string }).state === ConnectionState.Disconnected
    );
    expect(disconnCalls).toHaveLength(0);
  });

  it("clears the displaced heartbeat interval on same-socket same-target re-hello (ISS-8531)", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-same-rehello-leak");
    stubSmartFetch();

    await harness.registerSocketTarget(socket, "target-same-rehello");

    await rehello(socket, "target-same-rehello");

    (globalThis.fetch as ReturnType<typeof vi.fn>).mockClear();

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);

    const presenceCalls = (
      globalThis.fetch as ReturnType<typeof vi.fn>
    ).mock.calls.filter(
      ([, init]) =>
        (JSON.parse(String((init as RequestInit).body)) as { event: string })
          .event === "desktop.presence"
    );
    expect(presenceCalls).toHaveLength(2);
  });

  it("orphaned interval does not survive disconnect after same-target re-hello (ISS-8531)", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-same-rehello-disc");
    stubSmartFetch();

    await harness.registerSocketTarget(socket, "target-disc-rehello");
    await rehello(socket, "target-disc-rehello");

    await harness.disconnectSocketTarget(socket);

    (globalThis.fetch as ReturnType<typeof vi.fn>).mockClear();

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);

    const presenceCalls = (
      globalThis.fetch as ReturnType<typeof vi.fn>
    ).mock.calls.filter(
      ([, init]) =>
        (JSON.parse(String((init as RequestInit).body)) as { event: string })
          .event === "desktop.presence"
    );
    expect(presenceCalls).toHaveLength(0);
  });

  it("clears the displaced degradedTimer on same-socket same-target re-hello (ISS-8531)", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-same-rehello-degraded");

    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String((init as RequestInit).body)) as {
          event: string;
        };
        if (body.event === "desktop.hello") {
          return Promise.resolve(
            makeOkResponse({
              emit: [],
              targetId: "target-same-degraded",
              gatewaySessionId: "gw-sd",
            })
          );
        }
        if (body.event === "desktop.presence") {
          return Promise.reject(new Error("Heartbeat failed"));
        }
        return Promise.resolve(
          makeOkResponse({
            emit: [],
            targetId: "target-same-degraded",
            gatewaySessionId: "gw-sd",
          })
        );
      })
    );
    await harness.registerSocketTarget(socket, "target-same-degraded");

    await vi.advanceTimersByTimeAsync(30_000);

    stubSmartFetch();
    await rehello(socket, "target-same-degraded");

    mockEmitProtocolMetric.mockClear();

    await vi.advanceTimersByTimeAsync(60_000);

    const degradedCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) =>
        (c[0] as { metric: string; state?: string }).metric ===
          "connection_state_count" &&
        (c[0] as { state: string }).state === ConnectionState.Degraded
    );
    expect(degradedCalls).toHaveLength(0);
  });

  function forwardedPresencePayloads(): Record<string, unknown>[] {
    return (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)))
      .filter((body) => body.event === "desktop.presence")
      .map((body) => body.payload);
  }

  it("forwards an empty body for a presence frame that carries occupancy", async () => {
    const socket = harness.createMockRelaySocket("sock-presence-payload");
    stubSmartFetch();
    await harness.registerSocketTarget(socket, "target-presence-payload");

    await socket.handlers.get("desktop.presence")?.({
      state: "online",
      activeCommands: 2,
      queueDepth: 104,
      unexpected: { nested: "caller-controlled" },
    });

    expect(forwardedPresencePayloads()).toEqual([{}]);
  });

  it("clears the old heartbeatTimer when re-hello'ing for a different target", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-regs-T1-then-T2");

    stubSmartFetch();
    await harness.registerSocketTarget(socket, "target-rehello-T1");

    await socket.handlers.get("desktop.hello")?.({
      targetId: "target-rehello-T2",
      pluginVersion: "v1",
    });

    mockEmitProtocolMetric.mockClear();

    await vi.advanceTimersByTimeAsync(30_000);

    const presenceCalls = (
      globalThis.fetch as ReturnType<typeof vi.fn>
    ).mock.calls.filter(
      ([, init]) =>
        (JSON.parse(String((init as RequestInit).body)) as { event: string })
          .event === "desktop.presence"
    );
    expect(presenceCalls).toHaveLength(1);
    const presenceBody = JSON.parse(
      String((presenceCalls[0][1] as RequestInit).body)
    ) as { targetId: string };
    expect(presenceBody.targetId).toBe("target-rehello-T2");
  });

  it("clears the degradedTimer when re-hello'ing for a different target with pending degraded state", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-degraded-then-rehello");

    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String((init as RequestInit).body)) as {
          event: string;
        };
        if (body.event === "desktop.hello") {
          return Promise.resolve(
            makeOkResponse({
              emit: [],
              targetId: "target-degraded-T1",
              gatewaySessionId: "gw-d1",
            })
          );
        }
        if (body.event === "desktop.presence") {
          return Promise.reject(new Error("Heartbeat failed"));
        }
        return Promise.resolve(
          makeOkResponse({
            emit: [],
            targetId: "target-degraded-T1",
            gatewaySessionId: "gw-d1",
          })
        );
      })
    );
    await harness.registerSocketTarget(socket, "target-degraded-T1");

    await vi.advanceTimersByTimeAsync(30_000);

    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String((init as RequestInit).body)) as {
          event: string;
          payload?: { targetId?: string };
        };
        return Promise.resolve(
          makeOkResponse({
            emit: [],
            targetId: body.payload?.targetId ?? "target-degraded-T2",
            gatewaySessionId: "gw-d2",
          })
        );
      })
    );
    await socket.handlers.get("desktop.hello")?.({
      targetId: "target-degraded-T2",
      pluginVersion: "v1",
    });

    mockEmitProtocolMetric.mockClear();

    await vi.advanceTimersByTimeAsync(60_000);

    const degradedCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) =>
        (c[0] as { metric: string; state?: string }).metric ===
          "connection_state_count" &&
        (c[0] as { state: string }).state === ConnectionState.Degraded
    );
    expect(degradedCalls).toHaveLength(0);
  });

  it("deletes the old target's lastHeartbeatAckAt entry on re-hello so disconnect leaves size 0", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-orphan-rehello");
    stubSmartFetch();

    await harness.registerSocketTarget(socket, "target-orphan-T1");

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);

    const { lastHeartbeatAckAt } = await import("../index.js");
    expect(lastHeartbeatAckAt.has("target-orphan-T1")).toBe(true);

    await socket.handlers.get("desktop.hello")?.({
      targetId: "target-orphan-T2",
      pluginVersion: "v1",
    });

    expect(lastHeartbeatAckAt.has("target-orphan-T1")).toBe(false);

    await harness.disconnectSocketTarget(socket);

    expect(lastHeartbeatAckAt.size).toBe(0);
  });

  it("T2 heartbeat still works after re-hello from T1", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-rehello-hb-ok");
    stubSmartFetch();

    await harness.registerSocketTarget(socket, "target-hb-T1");

    await socket.handlers.get("desktop.hello")?.({
      targetId: "target-hb-T2",
      pluginVersion: "v1",
    });

    mockEmitProtocolMetric.mockClear();

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);

    const presenceCalls = (
      globalThis.fetch as ReturnType<typeof vi.fn>
    ).mock.calls.filter(
      ([, init]) =>
        (JSON.parse(String((init as RequestInit).body)) as { event: string })
          .event === "desktop.presence"
    );
    expect(presenceCalls.length).toBeGreaterThanOrEqual(1);
    const lastPresenceBody = JSON.parse(
      String((presenceCalls.at(-1)![1] as RequestInit).body)
    ) as { targetId: string };
    expect(lastPresenceBody.targetId).toBe("target-hb-T2");
  });

  it("does not re-orphan the old target when a presence probe resolves after re-hello", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-inflight-ack");

    let settleT1Presence: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as {
          event: string;
          payload?: { targetId?: string };
          targetId?: string;
        };
        const targetId =
          body.payload?.targetId ?? body.targetId ?? "unknown-target";
        if (
          body.event === "desktop.presence" &&
          targetId === "target-inflight-T1"
        ) {
          return new Promise<Response>((resolve) => {
            settleT1Presence = resolve;
          });
        }
        return Promise.resolve(
          makeOkResponse({
            emit: [],
            targetId,
            gatewaySessionId: `gw-${targetId}`,
          })
        );
      })
    );

    await harness.registerSocketTarget(socket, "target-inflight-T1");

    await vi.advanceTimersByTimeAsync(30_000);
    expect(settleT1Presence).toBeDefined();

    const { lastHeartbeatAckAt } = await import("../index.js");
    expect(lastHeartbeatAckAt.has("target-inflight-T1")).toBe(false);

    await socket.handlers.get("desktop.hello")?.({
      targetId: "target-inflight-T2",
      pluginVersion: "v1",
    });

    settleT1Presence?.(
      makeOkResponse({
        emit: [],
        targetId: "target-inflight-T1",
        gatewaySessionId: "gw-target-inflight-T1",
      })
    );
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);

    expect(lastHeartbeatAckAt.has("target-inflight-T1")).toBe(false);

    await harness.disconnectSocketTarget(socket);
    expect(lastHeartbeatAckAt.size).toBe(0);
  });

  it("does not arm a degraded timer when a presence probe rejects after re-hello", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-inflight-fail");

    let rejectT1Presence: ((error: Error) => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as {
          event: string;
          payload?: { targetId?: string };
          targetId?: string;
        };
        const targetId =
          body.payload?.targetId ?? body.targetId ?? "unknown-target";
        if (
          body.event === "desktop.presence" &&
          targetId === "target-latefail-T1"
        ) {
          return new Promise<Response>((_resolve, reject) => {
            rejectT1Presence = reject;
          });
        }
        return Promise.resolve(
          makeOkResponse({
            emit: [],
            targetId,
            gatewaySessionId: `gw-${targetId}`,
          })
        );
      })
    );

    await harness.registerSocketTarget(socket, "target-latefail-T1");

    await vi.advanceTimersByTimeAsync(30_000);
    expect(rejectT1Presence).toBeDefined();

    await socket.handlers.get("desktop.hello")?.({
      targetId: "target-latefail-T2",
      pluginVersion: "v1",
    });

    mockEmitProtocolMetric.mockClear();

    rejectT1Presence?.(new Error("late heartbeat failure"));
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(60_000);

    const degradedCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) =>
        (c[0] as { metric: string }).metric === "connection_state_count" &&
        (c[0] as { state: string }).state === ConnectionState.Degraded
    );
    expect(degradedCalls).toHaveLength(0);
  });
});

describe("cleanupExistingWorker — socket B taking over target T from socket A", () => {
  it("does not emit Disconnected when no existing worker exists for the target", async () => {
    const socket = harness.createMockRelaySocket("sock-first-for-target");
    mockEmitProtocolMetric.mockClear();
    await registerSocket(socket, "target-fresh-reg");

    const disconnCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) =>
        (c[0] as { metric: string; state?: string }).metric ===
          "connection_state_count" &&
        (c[0] as { state: string }).state === ConnectionState.Disconnected
    );
    expect(disconnCalls).toHaveLength(0);
  });

  it("emits Disconnected for the old socket when a new socket takes over the target", async () => {
    vi.useFakeTimers();
    const socketA = harness.createMockRelaySocket("sock-takeover-A");
    await registerSocket(socketA, "target-takeover");
    mockEmitProtocolMetric.mockClear();

    const socketB = harness.createMockRelaySocket("sock-takeover-B");
    stubSmartFetch();
    await harness.registerSocketTarget(socketB, "target-takeover");

    const disconnCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) =>
        (c[0] as { metric: string; state?: string }).metric ===
          "connection_state_count" &&
        (c[0] as { state: string }).state === ConnectionState.Disconnected
    );
    expect(disconnCalls).toHaveLength(1);
    expect(disconnCalls[0][0]).toMatchObject({
      computeTargetId: "target-takeover",
    });
  });

  it("emits reconnect_frequency metric when a new socket takes over", async () => {
    vi.useFakeTimers();
    const socketA = harness.createMockRelaySocket("sock-reconnect-A");
    await registerSocket(socketA, "target-reconnect-freq");

    const socketB = harness.createMockRelaySocket("sock-reconnect-B");
    stubSmartFetch();
    await harness.registerSocketTarget(socketB, "target-reconnect-freq");

    const reconnectCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) => (c[0] as { metric: string }).metric === "reconnect_frequency"
    );
    expect(reconnectCalls).toHaveLength(1);
  });

  it("clears the existing worker degradedTimer on takeover (L912)", async () => {
    vi.useFakeTimers();
    const socketA = harness.createMockRelaySocket("sock-degrade-takeover-A");

    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String((init as RequestInit).body)) as {
          event: string;
        };
        if (body.event === "desktop.hello") {
          return Promise.resolve(
            makeOkResponse({
              emit: [],
              targetId: "target-degrade-takeover",
              gatewaySessionId: "gw-dt",
            })
          );
        }
        if (body.event === "desktop.presence") {
          return Promise.reject(new Error("Heartbeat failed"));
        }
        return Promise.resolve(
          makeOkResponse({
            emit: [],
            targetId: "target-degrade-takeover",
            gatewaySessionId: "gw-dt",
          })
        );
      })
    );
    await harness.registerSocketTarget(socketA, "target-degrade-takeover");

    await vi.advanceTimersByTimeAsync(30_000);

    const socketB = harness.createMockRelaySocket("sock-degrade-takeover-B");
    stubSmartFetch();
    await harness.registerSocketTarget(socketB, "target-degrade-takeover");

    mockEmitProtocolMetric.mockClear();

    await vi.advanceTimersByTimeAsync(60_000);

    const degradedCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) =>
        (c[0] as { metric: string; state?: string }).metric ===
          "connection_state_count" &&
        (c[0] as { state: string }).state === ConnectionState.Degraded
    );
    expect(degradedCalls).toHaveLength(0);
  });
});
