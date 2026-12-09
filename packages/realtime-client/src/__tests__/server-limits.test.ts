import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import { REFRESH_AT_FRACTION } from "@repo/realtime-contract/held-token";
import {
  RealtimeEvent,
  SIGNAL_FLOOD_WINDOW_MS,
  SIGNAL_MAX_CHANNELS_PER_CONNECTION,
} from "@repo/realtime-contract/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RealtimeClient } from "../connection";
import type { RealtimeChannelListener } from "../port";
import { createClient, TOKEN_TTL_MS } from "./client-harness";
import { LimitedServer, NETWORK_LATENCY_MS } from "./limited-server";

const pollRestarts = vi.hoisted(() => ({ count: 0 }));

vi.mock("../poll", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../poll")>();
  return {
    ...actual,
    startListenerPoll: (listener: RealtimeChannelListener, live: boolean) => {
      const loop = actual.startListenerPoll(listener, live);
      if (loop === undefined) {
        return loop;
      }
      let wasLive = live;
      return {
        setLive(next: boolean) {
          if (wasLive && !next) {
            pollRestarts.count += 1;
          }
          wasLive = next;
          loop.setLive(next);
        },
        stop: () => loop.stop(),
      };
    },
  };
});

const ORG = "68df578d-c667-7e21-8131-c2dd9071b493";
const SESSIONS_VIEW_CHANNELS = 275;
const OBSERVE_MS = 6 * SIGNAL_FLOOD_WINDOW_MS;
const CAP = SIGNAL_MAX_CHANNELS_PER_CONNECTION;
const SWAP_LEAD_MS = 1050;
const STALL_MS = 2000;
const LATE_LEAVES = 20;

const clients: RealtimeClient[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  pollRestarts.count = 0;
});

afterEach(() => {
  for (const client of clients.splice(0)) {
    client.close();
  }
  vi.useRealTimers();
});

describe("createSocketIoRealtimeClient against the realtime service's limits (ISS-15255)", () => {
  it("holds 275 channels through a server disconnect without a refusal or a flood disconnect", async () => {
    const { server } = await subscribe(SESSIONS_VIEW_CHANNELS);

    server.kick();
    await vi.advanceTimersByTimeAsync(OBSERVE_MS);

    const { floodDisconnects, refusals, capRefusals } = server.stats;
    expect({ floodDisconnects, refusals, capRefusals }).toEqual({
      floodDisconnects: 0,
      refusals: 0,
      capRefusals: 0,
    });
  });

  it("never has more joins in flight than the channel cap", async () => {
    const { server } = await subscribe(SESSIONS_VIEW_CHANNELS);

    server.kick();
    await vi.advanceTimersByTimeAsync(OBSERVE_MS);

    expect(server.stats.maxJoinsInFlight).toBe(CAP);
  });

  it("polls every channel past the cap, and no channel within it", async () => {
    const { listeners } = await subscribe(SESSIONS_VIEW_CHANNELS);
    await vi.advanceTimersByTimeAsync(OBSERVE_MS);

    const live = listeners.slice(0, CAP);
    const pastCap = listeners.slice(CAP);
    expect(live.filter(({ counts }) => counts.polls > 0)).toHaveLength(0);
    expect(live.filter(({ counts }) => counts.resyncs === 1)).toHaveLength(CAP);
    expect(pastCap.filter(({ counts }) => counts.polls > 0)).toHaveLength(
      SESSIONS_VIEW_CHANNELS - CAP
    );
  });

  it("joins the first waiting channel once the server acks a held one's leave", async () => {
    const { server, listeners } = await subscribe(SESSIONS_VIEW_CHANNELS);
    const [first] = listeners;
    const waiting = listeners[CAP];
    if (first === undefined || waiting === undefined) {
      throw new Error("expected more channels than the cap");
    }

    first.leave();
    await vi.advanceTimersByTimeAsync(3 * NETWORK_LATENCY_MS);

    expect(joinsFor(server, channelNumbered(CAP))).toBe(1);
    expect(waiting.counts.resyncs).toBe(1);
  });

  it("swaps 275 channels for 275 others within the message bucket", async () => {
    const { client, server, listeners } = await subscribe(
      SESSIONS_VIEW_CHANNELS
    );

    for (const { leave } of listeners) {
      leave();
    }
    const next = joinAll(
      client,
      SESSIONS_VIEW_CHANNELS,
      SESSIONS_VIEW_CHANNELS
    );
    await vi.advanceTimersByTimeAsync(OBSERVE_MS);

    const { floodDisconnects, refusals } = server.stats;
    expect({ floodDisconnects, refusals }).toEqual({
      floodDisconnects: 0,
      refusals: 0,
    });
    expect(next.filter(({ counts }) => counts.resyncs === 1)).toHaveLength(CAP);
  });

  it("grows the reconnect delay while the server keeps disconnecting it", async () => {
    const server = new LimitedServer();
    server.kickAfterMs = 1000;
    joinAll(start(server), 0, SESSIONS_VIEW_CHANNELS);

    await vi.advanceTimersByTimeAsync(120_000);

    expect(reconnectDelays(server).slice(0, 8)).toEqual([
      500, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000,
    ]);
  });

  it.each([
    ["outlives", SIGNAL_FLOOD_WINDOW_MS - NETWORK_LATENCY_MS, [500, 500, 500]],
    [
      "falls short of",
      SIGNAL_FLOOD_WINDOW_MS - NETWORK_LATENCY_MS - 1,
      [500, 1000, 2000],
    ],
  ])(
    "resets the reconnect delay only when a connection %s the flood window",
    async (_label, kickAfterMs, delays) => {
      const server = new LimitedServer();
      server.kickAfterMs = kickAfterMs;
      joinAll(start(server), 0, SESSIONS_VIEW_CHANNELS);

      await vi.advanceTimersByTimeAsync(4 * SIGNAL_FLOOD_WINDOW_MS);

      expect(reconnectDelays(server).slice(0, 3)).toEqual(delays);
    }
  );

  it("costs one reconnect, one resync and one poll restart per channel within the cap", async () => {
    const { server, listeners } = await subscribe(SESSIONS_VIEW_CHANNELS);
    const connectsBefore = server.stats.connectCalls.length;
    const resyncsBefore = totalResyncs(listeners);
    const restartsBefore = pollRestarts.count;

    server.kick();
    await vi.advanceTimersByTimeAsync(OBSERVE_MS);

    expect({
      reconnects: server.stats.connectCalls.length - connectsBefore,
      resyncs: totalResyncs(listeners) - resyncsBefore,
      pollRestarts: pollRestarts.count - restartsBefore,
    }).toEqual({ reconnects: 1, resyncs: CAP, pollRestarts: CAP });
  });

  it("sends and acks a token refresh that comes due while a 275-for-275 swap drains the budget", async () => {
    const startedAt = Date.now();
    const { client, server, listeners } = await subscribe(
      SESSIONS_VIEW_CHANNELS
    );
    const refreshAt = startedAt + REFRESH_AT_FRACTION * TOKEN_TTL_MS;
    await vi.advanceTimersByTimeAsync(refreshAt - SWAP_LEAD_MS - Date.now());
    const connectsBefore = server.stats.connectCalls.length;

    for (const { leave } of listeners) {
      leave();
    }
    joinAll(client, SESSIONS_VIEW_CHANNELS, SESSIONS_VIEW_CHANNELS);
    await vi.advanceTimersByTimeAsync(
      startedAt + TOKEN_TTL_MS + SIGNAL_FLOOD_WINDOW_MS - Date.now()
    );

    const { refreshAcks, refreshRefusals, tokenExpiries } = server.stats;
    expect({
      refreshAcks,
      refreshRefusals,
      tokenExpiries,
      reconnects: server.stats.connectCalls.length - connectsBefore,
    }).toEqual({
      refreshAcks: 1,
      refreshRefusals: 0,
      tokenExpiries: 0,
      reconnects: 0,
    });
  });

  it("frees no slot for a leave the server refused after a bunched burst, so it keeps no room the client left", async () => {
    const { server, listeners } = await subscribe(SESSIONS_VIEW_CHANNELS);

    server.stallFor(STALL_MS);
    for (const { leave } of listeners.slice(0, CAP)) {
      leave();
    }
    await vi.advanceTimersByTimeAsync(STALL_MS / 2);
    for (const { leave } of listeners.slice(CAP, CAP + LATE_LEAVES)) {
      leave();
    }
    await vi.advanceTimersByTimeAsync(OBSERVE_MS);

    const subscribed = new Set(
      Array.from(
        { length: SESSIONS_VIEW_CHANNELS - CAP - LATE_LEAVES },
        (_, index) => channelNumbered(CAP + LATE_LEAVES + index)
      )
    );
    const rooms = server.rooms();
    expect(rooms.filter((channel) => !subscribed.has(channel))).toEqual([]);
    expect(rooms).toHaveLength(CAP);
  });
});

type CountedListener = {
  counts: { resyncs: number; polls: number };
  leave: () => void;
};

function start(server: LimitedServer): RealtimeClient {
  const { client } = createClient({ createSocket: server.create });
  clients.push(client);
  return client;
}

async function subscribe(count: number) {
  const server = new LimitedServer();
  const client = start(server);
  const listeners = joinAll(client, 0, count);
  await vi.advanceTimersByTimeAsync(SIGNAL_FLOOD_WINDOW_MS);
  return { server, client, listeners };
}

function joinAll(
  client: RealtimeClient,
  from: number,
  count: number
): CountedListener[] {
  return Array.from({ length: count }, (_, index) => {
    const counts = { resyncs: 0, polls: 0 };
    let loadedAt: number | undefined;
    const leave = client.join(channelNumbered(from + index), {
      onSignal: () => undefined,
      onResync: () => {
        counts.resyncs += 1;
        loadedAt = Date.now();
      },
      dataLoadedAt: () => loadedAt,
      poll: () => {
        counts.polls += 1;
        loadedAt = Date.now();
        return Promise.resolve();
      },
    });
    return { counts, leave };
  });
}

function channelNumbered(index: number): string {
  return formatChannelAddress(ChannelKind.Comments, ORG, [`session-${index}`]);
}

function joinsFor(server: LimitedServer, channel: string): number {
  return server.sockets
    .flatMap((socket) => socket.sent(RealtimeEvent.Join))
    .filter(({ args }) => {
      const [payload] = args;
      return (
        typeof payload === "object" &&
        payload !== null &&
        "channel" in payload &&
        payload.channel === channel
      );
    }).length;
}

function reconnectDelays(server: LimitedServer): number[] {
  const { connectCalls, serverDisconnects } = server.stats;
  return serverDisconnects.flatMap((disconnectedAt, index) => {
    const reconnectedAt = connectCalls[index + 1];
    return reconnectedAt === undefined ? [] : [reconnectedAt - disconnectedAt];
  });
}

function totalResyncs(listeners: CountedListener[]): number {
  return listeners.reduce((sum, { counts }) => sum + counts.resyncs, 0);
}
