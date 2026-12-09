import { type Socket as ClientSocket, io as ioClient } from "socket.io-client";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { reserveTestPort } from "./helpers/reserve-test-port.js";

const TEST_PORT = await reserveTestPort(25_000, 1500);
const TEST_API_URL = "http://127.0.0.1:19899";
const ORIGINAL_ENV = { ...process.env };
const SOCKET_EVENT_PATH = "/internal/relay/socket-event";

type ForwardedEvent = {
  event: string;
  payload?: unknown;
  targetId?: string;
};

const forwarded: ForwardedEvent[] = [];
const openSockets = new Set<ClientSocket>();
let stopRelay: (() => Promise<void>) | null = null;

function apiResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function fakeApi(url: string, init?: RequestInit): Promise<Response> {
  if (!url.endsWith(SOCKET_EVENT_PATH)) {
    return Promise.resolve(
      apiResponse({
        success: true,
        data: { organizationId: "org-1", userId: "user-1", scopes: ["write"] },
      })
    );
  }
  const request = JSON.parse(String(init?.body)) as ForwardedEvent & {
    payload?: { computeTargetId?: string };
  };
  forwarded.push(request);
  if (request.event !== "desktop.hello") {
    return Promise.resolve(apiResponse({ emit: [] }));
  }
  const targetId = request.payload?.computeTargetId ?? "target-unknown";
  return Promise.resolve(
    apiResponse({
      emit: [
        {
          event: "desktop.hello.ack",
          payload: { computeTargetId: targetId, sessionId: `gw-${targetId}` },
        },
      ],
      targetId,
      gatewaySessionId: `gw-${targetId}`,
    })
  );
}

function forwardedEvents(): string[] {
  return forwarded.map(({ event }) => event);
}

async function connectDesktop(): Promise<{
  socket: ClientSocket;
  received: string[];
}> {
  const received: string[] = [];
  const socket = ioClient(`http://127.0.0.1:${TEST_PORT}/desktop-gateway`, {
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
    auth: { token: "sk_live_retired_command_frames" },
  });
  openSockets.add(socket);
  socket.onAny((event: string) => {
    received.push(event);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", reject);
  });
  return { socket, received };
}

async function hello(socket: ClientSocket, targetId: string): Promise<void> {
  const acked = new Promise<void>((resolve) => {
    socket.once("desktop.hello.ack", () => resolve());
  });
  socket.emit("desktop.hello", {
    computeTargetId: targetId,
    maxInFlightCommands: 4,
    supportedOperations: [],
  });
  await acked;
}

async function presenceBarrier(socket: ClientSocket): Promise<void> {
  socket.emit("desktop.presence", {
    state: "online",
    activeCommands: 2,
    queueDepth: 7,
  });
  await waitForForwarded("desktop.presence");
}

async function waitForForwarded(event: string): Promise<void> {
  await vi.waitFor(() => {
    if (!forwardedEvents().includes(event)) {
      throw new Error(`${event} not forwarded yet`);
    }
  });
}

beforeAll(async () => {
  process.env.INTERNAL_API_SECRET = "test-secret-retired-commands";
  process.env.RELAY_PORT = String(TEST_PORT);
  process.env.CLOSEDLOOP_API_URL = TEST_API_URL;
  vi.stubGlobal("fetch", vi.fn(fakeApi));

  const relayModule = await import("../index");
  await relayModule.startRelayServer("127.0.0.1");
  stopRelay = relayModule.stopRelayServer;
}, 30_000);

afterEach(async () => {
  for (const socket of openSockets) {
    socket.disconnect();
  }
  openSockets.clear();
  await waitForForwarded("disconnect");
  forwarded.length = 0;
});

afterAll(async () => {
  if (stopRelay) {
    await stopRelay();
  }
  vi.unstubAllGlobals();
  process.env = { ...ORIGINAL_ENV };
});

describe("retired Desktop command frames on /desktop-gateway", () => {
  it("drops desktop.command.* frames from a registered Desktop without forwarding, answering or disconnecting", async () => {
    const { socket, received } = await connectDesktop();
    await hello(socket, "target-registered");

    socket.emit("desktop.command.ack", { commandId: "cmd-1", accepted: true });
    socket.emit("desktop.command.event", { commandId: "cmd-1", sequence: 1 });
    socket.emit("desktop.command.event.ack", {
      commandId: "cmd-1",
      sequence: 1,
    });
    await presenceBarrier(socket);

    expect(forwardedEvents()).toEqual(["desktop.hello", "desktop.presence"]);
    expect(received).toEqual(["desktop.hello.ack"]);
    expect(socket.connected).toBe(true);
  });

  it("does not buffer a command frame sent before hello and replay it after registration", async () => {
    const { socket } = await connectDesktop();

    socket.emit("desktop.command.event", { commandId: "cmd-2", sequence: 1 });
    await hello(socket, "target-pre-hello");
    await presenceBarrier(socket);

    expect(forwardedEvents()).toEqual(["desktop.hello", "desktop.presence"]);
  });

  it("completes hello for a Desktop that still sends maxInFlightCommands, and forwards none of its presence occupancy", async () => {
    const { socket } = await connectDesktop();
    await hello(socket, "target-occupancy");
    await presenceBarrier(socket);

    expect(forwarded[0]?.payload).toMatchObject({ maxInFlightCommands: 4 });
    expect(forwarded[1]).toMatchObject({
      event: "desktop.presence",
      targetId: "target-occupancy",
    });
    expect(forwarded[1]?.payload).toEqual({});
  });
});
