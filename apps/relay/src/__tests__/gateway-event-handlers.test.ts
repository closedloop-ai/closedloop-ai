import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { socketToTarget, workersByTargetId } from "../worker-registry.js";
import {
  createGatewayHarness,
  type MockRelaySocket,
} from "./gateway-harness.js";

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
  process.env.INTERNAL_API_SECRET = "test-secret-geh";
  process.env.RELAY_PORT = "20500";
  process.env.CLOSEDLOOP_API_URL = TEST_API_URL;
  await import("../index");
});

afterAll(() => {
  process.env = { ...ORIGINAL_ENV };
});

afterEach(async () => {
  vi.useRealTimers();
  await harness.cleanupRegisteredSockets();
  vi.unstubAllGlobals();
});

function makeOkResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    url: `${TEST_API_URL}/internal/relay/socket-event`,
    headers: { get: () => "application/json" },
    text: () => Promise.resolve(JSON.stringify(body)),
  } as unknown as Response;
}

function makeHelloResponse(targetId: string) {
  return makeOkResponse({
    emit: [],
    targetId,
    gatewaySessionId: `gw-${targetId}`,
  });
}

function makeEventResponse() {
  return makeOkResponse({ emit: [] });
}

async function registerAndStub(
  socket: MockRelaySocket,
  targetId: string
): Promise<void> {
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init: RequestInit) => {
      const body = JSON.parse(String((init as RequestInit).body)) as {
        event: string;
      };
      return Promise.resolve(
        body.event === "desktop.hello"
          ? makeHelloResponse(targetId)
          : makeEventResponse()
      );
    })
  );
  await harness.registerSocketTarget(socket, targetId);
}

describe("pre-registration buffering — events pushed to pendingBuffer before desktop.hello", () => {
  it("buffers desktop.presence before hello", () => {
    const socket = harness.createMockRelaySocket("sock-pre-presence");
    harness.getConnectionHandler()(socket);
    socket.handlers.get("desktop.presence")?.();
    expect(socket.data.pendingBuffer).toHaveLength(1);
    expect(socket.data.pendingBuffer?.[0]?.event).toBe("desktop.presence");
  });
});

describe("pushPendingBuffer at MAX_PENDING_BUFFER_SIZE (100) cap", () => {
  it("drops the 101st buffered event", () => {
    const socket = harness.createMockRelaySocket("sock-cap-generic");
    harness.getConnectionHandler()(socket);

    for (let i = 0; i < 100; i++) {
      socket.handlers.get("desktop.presence")?.({ state: "online" });
    }

    socket.handlers.get("desktop.presence")?.({ state: "overflow" });
    expect(socket.data.pendingBuffer).toHaveLength(100);
  });
});

describe("drainPendingBuffer — buffered events discarded when hello returns disconnect or no targetId", () => {
  function bufferPresenceTraffic(socket: MockRelaySocket): void {
    socket.handlers.get("desktop.presence")?.({ state: "online" });
    socket.handlers.get("desktop.presence")?.({ state: "degraded" });
  }

  it("discards the buffer without forwarding it when hello API returns disconnect:true", async () => {
    const socket = harness.createMockRelaySocket("sock-drain-disconnect");
    harness.getConnectionHandler()(socket);
    bufferPresenceTraffic(socket);
    expect(socket.data.pendingBuffer).toHaveLength(2);

    const fetchMock = vi
      .fn()
      .mockResolvedValue(makeOkResponse({ emit: [], disconnect: true }));
    vi.stubGlobal("fetch", fetchMock);

    await socket.handlers.get("desktop.hello")?.({
      targetId: "drain-target-disconnect",
    });

    expect(socket.data.pendingBuffer).toEqual([]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it("discards the buffer without forwarding it when hello API returns no targetId", async () => {
    const socket = harness.createMockRelaySocket("sock-drain-notarget");
    harness.getConnectionHandler()(socket);
    bufferPresenceTraffic(socket);
    expect(socket.data.pendingBuffer).toHaveLength(2);

    const fetchMock = vi.fn().mockResolvedValue(makeOkResponse({ emit: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await socket.handlers.get("desktop.hello")?.({
      targetId: "drain-target-notarget",
    });

    expect(socket.data.pendingBuffer).toEqual([]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(socketToTarget.has(socket.id)).toBe(false);
  });
});

describe("forward rejection paths — the arms with no ack callback to observe", () => {
  const NETWORK_ERROR = new Error("Network error");

  function flushTasks(): Promise<void> {
    return new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  it("drains the buffer and disconnects when the desktop.hello forward rejects", async () => {
    const socket = harness.createMockRelaySocket("sock-reject-hello");
    harness.getConnectionHandler()(socket);

    socket.handlers.get("desktop.presence")?.({ state: "online" });
    expect(socket.data.pendingBuffer).toHaveLength(1);

    const fetchMock = vi.fn().mockRejectedValue(NETWORK_ERROR);
    vi.stubGlobal("fetch", fetchMock);

    const helloHandler = socket.handlers.get("desktop.hello");
    expect(helloHandler).toBeDefined();
    await (helloHandler as (payload: unknown) => Promise<void>)({
      targetId: "target-reject-hello",
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(socket.data.pendingBuffer).toEqual([]);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(socketToTarget.has(socket.id)).toBe(false);
  });

  it("settles the desktop.presence handler when its forward rejects", async () => {
    const socket = harness.createMockRelaySocket("sock-reject-presence");
    await registerAndStub(socket, "target-reject-presence");

    const fetchMock = vi.fn().mockRejectedValue(NETWORK_ERROR);
    vi.stubGlobal("fetch", fetchMock);

    const presenceHandler = socket.handlers.get("desktop.presence");
    expect(presenceHandler).toBeDefined();

    let threw = false;
    try {
      await (presenceHandler as () => Promise<void>)();
    } catch {
      threw = true;
    }

    expect(threw).toBe(false);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("completes disconnect cleanup when the disconnect forward rejects", async () => {
    const socket = harness.createMockRelaySocket("sock-reject-disconnect");
    await registerAndStub(socket, "target-reject-disconnect");
    expect(workersByTargetId.has("target-reject-disconnect")).toBe(true);

    const fetchMock = vi.fn().mockRejectedValue(NETWORK_ERROR);
    vi.stubGlobal("fetch", fetchMock);

    socket.connected = false;
    await harness.disconnectSocketTarget(socket);
    await flushTasks();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(workersByTargetId.has("target-reject-disconnect")).toBe(false);
    expect(socketToTarget.has(socket.id)).toBe(false);
  });
});

describe("authenticated namespace — event registration surface", () => {
  it("registers exactly the known events and no catch-all", () => {
    const socket = harness.createMockRelaySocket("sock-event-surface");
    harness.getConnectionHandler()(socket);

    expect([...socket.handlers.keys()].sort()).toEqual(
      ["desktop.hello", "desktop.presence", "disconnect", "error"].sort()
    );
    expect(socket.onAny).not.toHaveBeenCalled();
  });

  it("registers no handler for the retired Desktop command events", () => {
    const socket = harness.createMockRelaySocket("sock-retired-command-events");
    harness.getConnectionHandler()(socket);

    for (const event of RETIRED_COMMAND_EVENTS) {
      expect(socket.handlers.has(event)).toBe(false);
    }
  });

  it("registers no handler for the retired legacy Desktop events", () => {
    const socket = harness.createMockRelaySocket("sock-retired-events");
    harness.getConnectionHandler()(socket);

    for (const event of RETIRED_DESKTOP_EVENTS) {
      expect(socket.handlers.has(event)).toBe(false);
    }
  });
});

const RETIRED_DESKTOP_EVENTS = [
  "desktop.telemetry",
  "desktop.analytics",
  "desktop.agent-sessions",
] as const;

const RETIRED_COMMAND_EVENTS = [
  "desktop.command.ack",
  "desktop.command.event",
  "desktop.command.event.ack",
] as const;
