import assert from "node:assert/strict";
import {
  createSocketIoRealtimeClient,
  type SocketIoRealtimeClientOptions,
} from "@repo/realtime-client/connection";
import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import {
  joinPayloadSchema,
  PROTOCOL_VERSION,
  RealtimeEvent,
  SIGNAL_MAX_CHANNELS_PER_CONNECTION,
} from "@repo/realtime-contract/protocol";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import { DesktopRealtimeHost } from "../src/main/realtime/desktop-realtime-host.js";
import type { DesktopAccountAdmission } from "../src/main/session/desktop-account-admission.js";
import {
  type DesktopRealtimeEvent,
  DesktopRealtimeEventKind,
} from "../src/shared/desktop-realtime-contract.js";

const CHANNEL_ORG_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const SESSIONS_VIEW_CHANNELS = 275;
const SERVICE_URL = "wss://realtime.example.test";
const ACCOUNT: DesktopAccountAdmission = {
  userId: "user-a",
  organizationId: "org-1",
  generation: 1,
};

type CreateSocket = NonNullable<SocketIoRealtimeClientOptions["createSocket"]>;

describe("DesktopRealtimeHost under the realtime channel cap (ISS-15255)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("of 275 held channels, joins only the 100 the per-connection cap allows on its one client, and forwards Joined for those alone", async () => {
    const joined: string[] = [];
    const createSocket: CreateSocket = (_url, options) =>
      acceptingSocket(options, joined);
    const host = new DesktopRealtimeHost({
      getAccountAdmission: () => ACCOUNT,
      fetchToken: () =>
        Promise.resolve({ token: "t", expiresAt: Date.now() + 600_000 }),
      clientVersion: "test",
      createClient: (options) =>
        createSocketIoRealtimeClient({
          ...options,
          url: SERVICE_URL,
          createSocket,
          random: () => 0.5,
        }),
    });
    const sent: DesktopRealtimeEvent[] = [];
    const holder = {
      id: 1,
      send: (event: DesktopRealtimeEvent) => sent.push(event),
    };

    for (let index = 0; index < SESSIONS_VIEW_CHANNELS; index += 1) {
      host.join(holder, channelNumbered(index));
    }
    await vi.advanceTimersByTimeAsync(60_000);

    assert.equal(joined.length, SIGNAL_MAX_CHANNELS_PER_CONNECTION);
    assert.deepEqual(
      sent
        .filter(({ event }) => event === DesktopRealtimeEventKind.Joined)
        .map((event) => ("channel" in event ? event.channel : undefined)),
      Array.from({ length: SIGNAL_MAX_CHANNELS_PER_CONNECTION }, (_, index) =>
        channelNumbered(index)
      )
    );
    host.dispose();
  });
});

function channelNumbered(index: number): string {
  return formatChannelAddress(ChannelKind.Comments, CHANNEL_ORG_ID, [
    `session-${index}`,
  ]);
}

function acceptingSocket(
  options: Parameters<CreateSocket>[1],
  joined: string[]
): ReturnType<CreateSocket> {
  const handlers = new Map<string, ((...args: unknown[]) => void)[]>();
  const fire = (event: string, ...args: unknown[]) => {
    for (const handler of handlers.get(event) ?? []) {
      handler(...args);
    }
  };
  const socket = {
    connected: false,
    connect() {
      setTimeout(() => {
        const { auth } = options;
        if (typeof auth !== "function") {
          throw new Error("auth is not a function");
        }
        auth(() => {
          socket.connected = true;
          fire("connect");
          fire(RealtimeEvent.Welcome, {
            connectionId: "conn-1",
            protocol: PROTOCOL_VERSION,
          });
        });
      }, 0);
    },
    disconnect() {
      if (socket.connected) {
        socket.connected = false;
        fire("disconnect", "io client disconnect");
      }
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      handlers.set(event, [...(handlers.get(event) ?? []), listener]);
    },
    emit(event: string, ...args: unknown[]) {
      const parsed = joinPayloadSchema.safeParse(args[0]);
      const ack = args.at(-1);
      if (
        event !== RealtimeEvent.Join ||
        !parsed.success ||
        typeof ack !== "function"
      ) {
        return;
      }
      joined.push(parsed.data.channel);
      setTimeout(() => ack({ ok: true, channelId: parsed.data.channel }), 0);
    },
    io: { on: () => undefined },
  };
  return socket;
}
