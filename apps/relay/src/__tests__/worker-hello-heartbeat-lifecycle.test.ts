import { DesktopHelloNackReason } from "@repo/api/src/types/compute-target";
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
import { socketToTarget } from "../worker-registry.js";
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
const TEST_API_URL = "http://127.0.0.1:19882";

const harness = createGatewayHarness(socketIoMocks.namespace);

beforeAll(async () => {
  process.env.INTERNAL_API_SECRET = "test-secret-whl";
  process.env.RELAY_PORT = "20504";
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

const { makeErrorResponse, makeOkResponse, registerSocket, stubSmartFetch } =
  createWorkerLifecycleFetchFixtures(TEST_API_URL, harness);

describe("desktop.hello lifecycle", () => {
  it("calls socket.disconnect and drains buffer when API returns disconnect:true", async () => {
    const socket = harness.createMockRelaySocket("sock-hello-disconnect");
    harness.getConnectionHandler()(socket);

    socket.handlers.get("desktop.presence")?.({ state: "online" });
    expect(socket.data.pendingBuffer).toHaveLength(1);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(makeOkResponse({ emit: [], disconnect: true }))
    );

    await socket.handlers.get("desktop.hello")?.({
      targetId: "target-hello-disc",
    });

    expect(socket.disconnect).toHaveBeenCalledOnce();
    expect(socket.data.pendingBuffer).toEqual([]);
  });

  it("does not register worker when socket.connected is false after hello await", async () => {
    const socket = harness.createMockRelaySocket("sock-hello-disconn-during");
    harness.getConnectionHandler()(socket);
    mockEmitProtocolMetric.mockClear();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => {
        socket.connected = false;
        return Promise.resolve(
          makeOkResponse({
            emit: [],
            targetId: "target-disconn-during",
            gatewaySessionId: "gw-dd",
          })
        );
      })
    );

    await socket.handlers.get("desktop.hello")?.({
      targetId: "target-disconn-during",
    });

    const onlineCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) =>
        (c[0] as { metric: string; state?: string }).metric ===
          "connection_state_count" &&
        (c[0] as { state: string }).state === ConnectionState.Online
    );
    expect(onlineCalls).toHaveLength(0);
  });

  it("registers worker when the hello payload is not an object", async () => {
    const socket = harness.createMockRelaySocket("sock-hello-non-obj-payload");
    harness.getConnectionHandler()(socket);

    const forwardedRequests: Array<{
      event: string;
      gatewaySessionId?: string;
      payload?: Record<string, unknown>;
      targetId?: string;
    }> = [];

    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const request = JSON.parse(String(init.body)) as {
          event: string;
          gatewaySessionId?: string;
          payload?: Record<string, unknown>;
          targetId?: string;
        };
        forwardedRequests.push(request);

        const response =
          request.event === "desktop.hello"
            ? {
                emit: [],
                targetId: "target-non-obj",
                gatewaySessionId: "gw-no",
              }
            : { emit: [] };
        return Promise.resolve(makeOkResponse(response));
      })
    );

    await socket.handlers.get("desktop.hello")?.("not-an-object");
    harness.registeredTestSockets.add(socket);

    await socket.handlers.get("desktop.presence")?.({ state: "online" });

    const presenceRequest = forwardedRequests.find(
      ({ event }) => event === "desktop.presence"
    );
    expect(presenceRequest).toMatchObject({
      gatewaySessionId: "gw-no",
      targetId: "target-non-obj",
    });
  });

  it("drains buffer when hello API returns no targetId", async () => {
    const socket = harness.createMockRelaySocket("sock-hello-no-target-id");
    harness.getConnectionHandler()(socket);

    socket.handlers.get("desktop.presence")?.({ state: "online" });
    expect(socket.data.pendingBuffer).toHaveLength(1);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(makeOkResponse({ emit: [] }))
    );
    await socket.handlers.get("desktop.hello")?.({ targetId: "irrelevant" });

    expect(socket.data.pendingBuffer).toEqual([]);
  });
});

async function driveHello(
  socketId: string,
  response: Response
): Promise<{
  socket: MockRelaySocket;
  fetchMock: ReturnType<typeof vi.fn>;
}> {
  const socket = harness.createMockRelaySocket(socketId);
  harness.getConnectionHandler()(socket);

  socket.handlers.get("desktop.presence")?.({ state: "online" });
  if (socket.data.pendingBuffer?.length !== 1) {
    throw new Error("Expected the presence to be buffered before hello");
  }

  const helloHandler = socket.handlers.get("desktop.hello");
  if (!helloHandler) {
    throw new Error("Expected desktop.hello handler to be registered");
  }
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  await helloHandler({ targetId: "irrelevant" });
  return { socket, fetchMock };
}

const NON_JSON_200 = {
  ok: true,
  status: 200,
  url: `${TEST_API_URL}/internal/relay/socket-event`,
  headers: { get: () => "text/html" },
  text: () => Promise.resolve("<html>gateway error</html>"),
} as unknown as Response;

describe("desktop.hello — the API call produced no usable answer", () => {
  it.each([
    ["a 5xx status", "sock-hello-api-500", () => makeErrorResponse(500)],
    ["a 200 with a non-JSON body", "sock-hello-non-json", () => NON_JSON_200],
    [
      "a 200 whose `emit` is not an array",
      "sock-hello-emit-not-array",
      () => makeOkResponse({ emit: null, targetId: "target-emit-not-array" }),
    ],
  ])("nacks and disconnects on %s", async (_label, socketId, makeResponse) => {
    const { socket, fetchMock } = await driveHello(socketId, makeResponse());

    expect(socket.emit).toHaveBeenCalledWith("desktop.hello.nack", {
      reason: DesktopHelloNackReason.InternalError,
    });
    expect(socket.data.pendingBuffer).toEqual([]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(socketToTarget.has(socket.id)).toBe(false);
  });

  it("does NOT nack or disconnect when the API legitimately answers with no targetId", async () => {
    const { socket, fetchMock } = await driveHello(
      "sock-hello-no-target-control",
      makeOkResponse({ emit: [] })
    );

    expect(socket.data.pendingBuffer).toEqual([]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(socket.emit).not.toHaveBeenCalledWith(
      "desktop.hello.nack",
      expect.anything()
    );
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it("does NOT nack or disconnect when the API body itself carries a forwardFailed key", async () => {
    const { socket } = await driveHello(
      "sock-hello-peer-owned-flag",
      makeOkResponse({
        emit: [],
        targetId: "target-peer-owned-flag",
        forwardFailed: "false",
      })
    );

    expect(socket.emit).not.toHaveBeenCalledWith(
      "desktop.hello.nack",
      expect.anything()
    );
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(socketToTarget.get(socket.id)).toBe("target-peer-owned-flag");
  });
});

describe("disconnect handler — is/is-not the current owner", () => {
  it("emits Disconnected and forwards disconnect to API when socket is the current owner", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-owner-disconnect");
    stubSmartFetch({ "desktop.hello": { helloGatewayId: "hello-gateway" } });
    await harness.registerSocketTarget(socket, "target-owner-disc");
    mockEmitProtocolMetric.mockClear();
    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockClear();

    socket.connected = false;
    await harness.disconnectSocketTarget(socket);

    const disconnCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) =>
        (c[0] as { metric: string; state?: string }).metric ===
          "connection_state_count" &&
        (c[0] as { state: string }).state === ConnectionState.Disconnected
    );
    expect(disconnCalls).toHaveLength(1);

    const disconnectForwards = fetchMock.mock.calls.filter(([, init]) => {
      const body = JSON.parse(String((init as RequestInit).body)) as {
        event: string;
      };
      return body.event === "disconnect";
    });
    expect(disconnectForwards).toHaveLength(1);
    expect(JSON.parse(String(disconnectForwards[0]?.[1]?.body))).toMatchObject({
      payload: { gatewayId: "hello-gateway" },
    });
  });

  it("does not emit Disconnected or notify API when socket is not the current owner", async () => {
    vi.useFakeTimers();
    const socketA = harness.createMockRelaySocket("sock-non-owner-A");
    await registerSocket(socketA, "target-non-owner");

    const socketB = harness.createMockRelaySocket("sock-non-owner-B");
    stubSmartFetch();
    await harness.registerSocketTarget(socketB, "target-non-owner");

    mockEmitProtocolMetric.mockClear();
    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockClear();

    socketA.connected = false;
    const disconnectHandlerA = socketA.handlers.get("disconnect");
    await disconnectHandlerA?.("transport close");

    const disconnCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) =>
        (c[0] as { metric: string; state?: string }).metric ===
          "connection_state_count" &&
        (c[0] as { state: string }).state === ConnectionState.Disconnected
    );
    expect(disconnCalls).toHaveLength(0);

    const disconnectForwards = fetchMock.mock.calls.filter(([, init]) => {
      const body = JSON.parse(String((init as RequestInit).body)) as {
        event: string;
      };
      return body.event === "disconnect";
    });
    expect(disconnectForwards).toHaveLength(0);
  });
});

describe("heartbeat lifecycle — heartbeat_freshness metric and presence body", () => {
  it("does not emit heartbeat_freshness on the first heartbeat (no previous ack)", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-hb-freshness-first");
    stubSmartFetch();
    await harness.registerSocketTarget(socket, "target-hb-freshness-first");

    mockEmitProtocolMetric.mockClear();

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);

    const freshnessCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) => (c[0] as { metric: string }).metric === "heartbeat_freshness"
    );
    expect(freshnessCalls).toHaveLength(0);
  });

  it("emits heartbeat_freshness metric on the second heartbeat (previous ack exists)", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-hb-freshness-second");
    stubSmartFetch();
    await harness.registerSocketTarget(socket, "target-hb-freshness-second");

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);

    mockEmitProtocolMetric.mockClear();

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);

    const freshnessCalls = mockEmitProtocolMetric.mock.calls.filter(
      (c) => (c[0] as { metric: string }).metric === "heartbeat_freshness"
    );
    expect(freshnessCalls).toHaveLength(1);
    expect(freshnessCalls[0][0]).toMatchObject({
      metric: "heartbeat_freshness",
      computeTargetId: "target-hb-freshness-second",
    });
    expect(typeof (freshnessCalls[0][0] as { value: unknown }).value).toBe(
      "number"
    );
  });

  function forwardedPresencePayloads(): Record<string, unknown>[] {
    return (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)))
      .filter((body) => body.event === "desktop.presence")
      .map((body) => body.payload);
  }

  it("forwards an empty presence body after the desktop reported activeCommands", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-hb-occupancy");
    stubSmartFetch();
    await harness.registerSocketTarget(socket, "target-hb-occupancy");

    await socket.handlers.get("desktop.presence")?.({
      state: "online",
      activeCommands: 2,
      queueDepth: 7,
    });
    expect(forwardedPresencePayloads()).toEqual([{}]);

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);

    expect(forwardedPresencePayloads()).toEqual([{}, {}]);
  });

  it("uses the hello's gateway in both presence paths", async () => {
    vi.useFakeTimers();
    const socket = harness.createMockRelaySocket("sock-hb-gateway");
    stubSmartFetch({ "desktop.hello": { helloGatewayId: "hello-gateway" } });
    await harness.registerSocketTarget(socket, "target-hb-gateway");

    await socket.handlers.get("desktop.presence")?.({
      gatewayId: "forged-presence-gateway",
      activeCommands: 2,
    });
    await vi.advanceTimersByTimeAsync(30_000);

    expect(forwardedPresencePayloads()).toEqual([
      { gatewayId: "hello-gateway" },
      { gatewayId: "hello-gateway" },
    ]);
  });
});

describe("presence answered with disconnect — the member left the organization", () => {
  const LEAVER = "user-leaver";

  function stubApiAfterLeaverLeft(): void {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as {
          event: string;
          payload?: { targetId?: string };
          auth?: { userId?: string };
        };
        if (body.event === "desktop.hello") {
          const targetId = body.payload?.targetId ?? "unknown-target";
          return Promise.resolve(makeOkResponse({ emit: [], targetId }));
        }
        const departed =
          body.event === "desktop.presence" && body.auth?.userId === LEAVER;
        return Promise.resolve(
          makeOkResponse(
            departed ? { emit: [], disconnect: true } : { emit: [] }
          )
        );
      })
    );
  }

  async function registerMember(
    userId: string,
    targetId: string
  ): Promise<MockRelaySocket> {
    const socket = harness.createMockRelaySocket(`sock-${userId}`);
    socket.data.auth = { organizationId: "org-1", userId };
    await harness.registerSocketTarget(socket, targetId);
    return socket;
  }

  it("closes the leaver's socket at the next heartbeat and keeps a colleague's open", async () => {
    vi.useFakeTimers();
    stubApiAfterLeaverLeft();
    const leaver = await registerMember(LEAVER, "target-leaver");
    const colleague = await registerMember(
      "user-colleague",
      "target-colleague"
    );

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(0);

    expect(leaver.disconnect).toHaveBeenCalledExactlyOnceWith(true);
    expect(colleague.disconnect).not.toHaveBeenCalled();
    expect(socketToTarget.get(colleague.id)).toBe("target-colleague");
  });

  it("closes the leaver's socket on the desktop's own presence frame", async () => {
    stubApiAfterLeaverLeft();
    const leaver = await registerMember(LEAVER, "target-leaver-frame");
    const colleague = await registerMember(
      "user-colleague",
      "target-colleague-frame"
    );

    await leaver.handlers.get("desktop.presence")?.({ state: "online" });
    await colleague.handlers.get("desktop.presence")?.({ state: "online" });

    expect(leaver.disconnect).toHaveBeenCalledExactlyOnceWith(true);
    expect(colleague.disconnect).not.toHaveBeenCalled();
  });
});
