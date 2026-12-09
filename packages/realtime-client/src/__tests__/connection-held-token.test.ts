import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import {
  HELD_TOKEN_EXPIRY_MARGIN_MS,
  REFRESH_AT_FRACTION,
} from "@repo/realtime-contract/held-token";
import {
  type IssuedRealtimeToken,
  RealtimeEvent,
} from "@repo/realtime-contract/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RealtimeStatus } from "../port";
import {
  openConnection,
  SERVICE_URL,
  settle,
  startClient,
  TOKEN_TTL_MS,
} from "./client-harness";
import type { FakeSocket } from "./fake-socket";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createSocketIoRealtimeClient: held token (ISS-13325)", () => {
  it("presents the held token after a transport drop, fetching nothing", async () => {
    const { socket, getToken } = await startClient();
    await openConnection(socket);

    socket.drop("transport close");

    await expect(socket.handshake()).resolves.toMatchObject({
      token: "token-1",
    });
    expect(getToken).toHaveBeenCalledTimes(1);
  });

  it("presents the held token on the reconnect a drain hint schedules", async () => {
    const { socket, getToken } = await startClient();
    await openConnection(socket);

    socket.fire(RealtimeEvent.Drain, { afterMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(socket.calls).toEqual(["connect", "disconnect", "connect"]);

    await expect(socket.handshake()).resolves.toMatchObject({
      token: "token-1",
    });
    expect(getToken).toHaveBeenCalledTimes(1);
  });

  it("presents the held token again after a rate_limited refusal", async () => {
    const { socket, getToken } = await startClient();
    await socket.handshake();

    socket.refuse(RealtimeErrorCode.RateLimited);
    await vi.advanceTimersByTimeAsync(500);
    expect(socket.calls).toEqual(["connect", "connect"]);

    await expect(socket.handshake()).resolves.toMatchObject({
      token: "token-1",
    });
    expect(getToken).toHaveBeenCalledTimes(1);
  });

  it("fetches exactly once when the held token expires while disconnected", async () => {
    const { socket, getToken } = await startClient();
    await openConnection(socket);
    socket.drop("transport close");

    vi.setSystemTime(Date.now() + TOKEN_TTL_MS - HELD_TOKEN_EXPIRY_MARGIN_MS);

    await expect(socket.handshake()).resolves.toMatchObject({
      token: "token-2",
    });
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it("fetches once after an unauthorized refusal, and closes when the fetched token is refused too", async () => {
    const { socket, getToken, client } = await startClient();
    await socket.handshake();

    socket.refuse(RealtimeErrorCode.Unauthorized);
    await vi.advanceTimersByTimeAsync(500);
    await expect(socket.handshake()).resolves.toMatchObject({
      token: "token-2",
    });
    expect(getToken).toHaveBeenCalledTimes(2);

    socket.refuse(RealtimeErrorCode.Unauthorized);
    expect(client.status()).toBe(RealtimeStatus.Closed);
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it("fetches exactly once after a token_expired refusal at the handshake", async () => {
    const { socket, getToken } = await startClient();
    await socket.handshake();

    socket.refuse(RealtimeErrorCode.TokenExpired);
    await vi.advanceTimersByTimeAsync(500);

    await expect(socket.handshake()).resolves.toMatchObject({
      token: "token-2",
    });
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it("holds the token an accepted refresh swapped in", async () => {
    const { socket, getToken } = await startClient();
    await refreshOnce(socket, {
      ok: true,
      expiresAt: Date.now() + 2 * TOKEN_TTL_MS,
    });

    socket.drop("transport close");

    await expect(socket.handshake()).resolves.toMatchObject({
      token: "token-2",
    });
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it("keeps the original token held when a refresh is refused", async () => {
    const { socket, getToken } = await startClient();
    await refreshOnce(socket, {
      ok: false,
      code: RealtimeErrorCode.Internal,
    });

    socket.drop("transport close");

    await expect(socket.handshake()).resolves.toMatchObject({
      token: "token-1",
    });
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it("rejoins on a fetched token when a join on the held token is refused forbidden, and drops it when the fetched token is refused too", async () => {
    const { socket, getToken, client } = await startClient();
    await openConnection(socket);
    const onError = vi.fn();
    client.join(CHANNEL, { onSignal: vi.fn(), onResync: vi.fn(), onError });
    socket.ack(RealtimeEvent.Join, { ok: true, channelId: CHANNEL });
    socket.drop("transport close");
    await expect(openConnection(socket)).resolves.toMatchObject({
      token: "token-1",
    });

    socket.ack(RealtimeEvent.Join, FORBIDDEN);
    await settle();

    expect(onError).not.toHaveBeenCalled();
    await expect(openConnection(socket)).resolves.toMatchObject({
      token: "token-2",
    });
    expect(getToken).toHaveBeenCalledTimes(2);
    expect(socket.sent(RealtimeEvent.Join)).toHaveLength(3);

    socket.ack(RealtimeEvent.Join, FORBIDDEN);
    expect(onError).toHaveBeenCalledWith(RealtimeErrorCode.Forbidden);
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it("moves to the url a refreshed token names on the next reconnect, fetching nothing", async () => {
    const getToken = vi
      .fn<() => Promise<IssuedRealtimeToken>>()
      .mockResolvedValueOnce({
        token: "token-1",
        expiresAt: Date.now() + TOKEN_TTL_MS,
      })
      .mockImplementationOnce(() =>
        Promise.resolve({
          token: "token-2",
          expiresAt: Date.now() + TOKEN_TTL_MS,
          url: OTHER_TOKEN_URL,
        })
      );
    const { sockets, socket } = await startClient({ getToken });
    expect(socket.url).toBe(SERVICE_URL);
    await refreshOnce(socket, {
      ok: true,
      expiresAt: Date.now() + TOKEN_TTL_MS,
    });
    socket.drop("transport close");
    const presented = vi.fn();

    socket.runAuth(presented);
    await settle();

    expect(presented).not.toHaveBeenCalled();
    const [, moved] = sockets.created;
    expect(moved?.url).toBe(OTHER_TOKEN_URL);
    await expect(moved?.handshake()).resolves.toMatchObject({
      token: "token-2",
    });
    expect(getToken).toHaveBeenCalledTimes(2);
  });
});

const OTHER_TOKEN_URL = "wss://moved.example.test";

const CHANNEL = formatChannelAddress(
  ChannelKind.Comments,
  "68df578d-c667-7e21-8131-c2dd9071b493",
  ["artifact-a"]
);

const FORBIDDEN = { ok: false, code: RealtimeErrorCode.Forbidden };

async function refreshOnce(socket: FakeSocket, ack: unknown) {
  await openConnection(socket);
  await vi.advanceTimersByTimeAsync(TOKEN_TTL_MS * REFRESH_AT_FRACTION);
  socket.ack(RealtimeEvent.Refresh, ack);
}
