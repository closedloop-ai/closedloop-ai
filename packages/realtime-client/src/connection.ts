import {
  RealtimeErrorCode,
  type RealtimeErrorCode as RealtimeErrorCodeValue,
  toRealtimeErrorCode,
} from "@repo/realtime-contract/error-codes";
import { isHeldTokenUsable } from "@repo/realtime-contract/held-token";
import {
  drainPayloadSchema,
  errorPayloadSchema,
  type IssuedRealtimeToken,
  PROTOCOL_VERSION,
  RealtimeEvent,
  type RefreshPayload,
  realtimeServiceUrlSchema,
  refreshAckSchema,
  SIGNAL_FLOOD_WINDOW_MS,
} from "@repo/realtime-contract/protocol";
import { io } from "socket.io-client";
import { z } from "zod";
import { backoffDelayMs, clampTimerDelayMs } from "./backoff";
import { createChannelRegistry } from "./channels";
import { startListenerPoll } from "./poll";
import { type RealtimeClientPort, RealtimeStatus } from "./port";
import {
  type CreateRealtimeSocket,
  RECONNECT_BACKOFF,
  type RealtimeSocket,
  realtimeSocketOptions,
  type SocketAuth,
} from "./socket";
import { createStatusStore } from "./status";
import { createTokenRefresher, type TokenLifetime } from "./token-refresh";

export type SocketIoRealtimeClientOptions = {
  url?: string;
  getToken: () => Promise<IssuedRealtimeToken>;
  clientVersion: string;
  createSocket?: CreateRealtimeSocket;
  now?: () => number;
  random?: () => number;
};

export type RealtimeClient = RealtimeClientPort & {
  close: () => void;
};

export function createSocketIoRealtimeClient(
  options: SocketIoRealtimeClientOptions
): RealtimeClient {
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const createSocket = options.createSocket ?? io;
  const fallbackUrl = toServiceUrl(options.url);
  const status = createStatusStore();

  let closed = false;
  let closedWith: RealtimeErrorCodeValue = RealtimeErrorCode.Internal;
  let everOpen = false;
  let unauthorizedStreak = 0;
  let reconnectAttempt = 0;
  let connectedAt: number | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let fetchAttempt = 0;
  let handshakeLifetime: TokenLifetime | undefined;
  let socket: RealtimeSocket | undefined;
  let socketUrl: string | undefined;
  let held: FetchedToken | undefined;
  let heldOpenedSocket = false;
  let unpresented: FetchedToken | undefined;
  let claimsFromHeld = false;

  const fetchToken = (): Promise<FetchedToken> =>
    options.getToken().then((issued) => ({ issued, receivedAt: now() }));

  const nextFetchAttempt = (): (() => boolean) => {
    fetchAttempt += 1;
    const attempt = fetchAttempt;
    const owner = socket;
    return () => !closed && attempt === fetchAttempt && owner === socket;
  };

  const present = (
    fetched: FetchedToken,
    callback: Parameters<SocketAuth>[0]
  ) => {
    heldOpenedSocket = false;
    claimsFromHeld = fetched !== unpresented;
    unpresented = undefined;
    handshakeLifetime = {
      expiresAt: fetched.issued.expiresAt,
      receivedAt: fetched.receivedAt,
    };
    callback({
      token: fetched.issued.token,
      protocol: PROTOCOL_VERSION,
      clientVersion: options.clientVersion,
    });
  };

  const fetchEndpoint = (
    onResolved: (url: string, fetched: FetchedToken) => void,
    onFailed: () => void
  ) => {
    const isCurrent = nextFetchAttempt();
    fetchToken().then(
      (fetched) => {
        if (!isCurrent()) {
          return;
        }
        held = fetched;
        unpresented = fetched;
        const url = endpointOf(fetched);
        if (url === undefined) {
          failWithoutUrl();
        } else {
          onResolved(url, fetched);
        }
      },
      () => {
        if (isCurrent()) {
          onFailed();
        }
      }
    );
  };

  const endpointOf = (fetched: FetchedToken): string | undefined =>
    toServiceUrl(fetched.issued.url) ?? socketUrl ?? fallbackUrl;

  const presentAt = (
    url: string,
    fetched: FetchedToken,
    callback: Parameters<SocketAuth>[0]
  ) => {
    if (url === socketUrl) {
      present(fetched, callback);
    } else {
      openSocket(url, fetched);
    }
  };

  const discardHeld = () => {
    held = undefined;
    heldOpenedSocket = false;
  };

  const auth: SocketAuth = (callback) => {
    const reusable = held;
    if (
      reusable !== undefined &&
      (heldOpenedSocket || isHeldTokenUsable(reusable.issued, now()))
    ) {
      const url = endpointOf(reusable);
      if (url === undefined) {
        failWithoutUrl();
      } else {
        presentAt(url, reusable, callback);
      }
      return;
    }
    fetchEndpoint(
      (url, fetched) => presentAt(url, fetched, callback),
      () => {
        socket?.disconnect();
        reconnectWithBackoff();
      }
    );
  };

  const start = () => fetchEndpoint(openSocket, reconnectWithBackoff);

  const retriesForbiddenJoin = (): boolean => {
    if (!claimsFromHeld) {
      return false;
    }
    discardHeld();
    socket?.disconnect();
    reconnectAfter(0);
    return true;
  };

  const channels = createChannelRegistry(
    {
      isConnected: () => socket?.connected === true,
      isOpen: () => status.get() === RealtimeStatus.Open,
      emit: (event, payload, ack) => {
        if (socket?.connected) {
          socket.emit(event, payload, ...(ack ? [ack] : []));
        }
      },
    },
    { now, random, retriesForbiddenJoin }
  );
  status.subscribe(channels.onStatusChange);

  const refresher = createTokenRefresher({
    getToken: options.getToken,
    now,
    random,
    onRenewed: (renewed) => {
      held = renewed;
      heldOpenedSocket = false;
      claimsFromHeld = false;
    },
    sendRefresh: (token, onAck) => {
      if (!socket?.connected) {
        return;
      }
      channels.chargeRefresh();
      const payload: RefreshPayload = { token };
      socket.emit(RealtimeEvent.Refresh, payload, (raw: unknown) => {
        const ack = refreshAckSchema.safeParse(raw);
        if (ack.success) {
          onAck(ack.data);
        }
      });
    },
  });

  const clearReconnect = () => {
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
  };

  const reconnectAfter = (delayMs: number) => {
    clearReconnect();
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      if (closed) {
        return;
      }
      if (socket === undefined) {
        start();
      } else {
        socket.connect();
      }
    }, clampTimerDelayMs(delayMs));
  };

  const reconnectWithBackoff = () => {
    reconnectAfter(backoffDelayMs(reconnectAttempt, RECONNECT_BACKOFF, random));
    reconnectAttempt += 1;
  };

  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    clearReconnect();
    refresher.stop();
    channels.dispose();
    socket?.disconnect();
    status.set(RealtimeStatus.Closed);
  };

  const closeFor = (code: RealtimeErrorCodeValue) => {
    closedWith = code;
    channels.failAll(code);
    close();
  };

  const failWithoutUrl = () => closeFor(RealtimeErrorCode.Internal);

  const onConnectError = (code: RealtimeErrorCodeValue | undefined) => {
    if (code === RealtimeErrorCode.UnknownKind) {
      closeFor(code);
      return;
    }
    if (
      code === RealtimeErrorCode.Unauthorized ||
      code === RealtimeErrorCode.TokenExpired
    ) {
      discardHeld();
    }
    if (code === RealtimeErrorCode.Unauthorized) {
      unauthorizedStreak += 1;
      if (unauthorizedStreak >= MAX_UNAUTHORIZED_STREAK) {
        closeFor(code);
        return;
      }
    } else {
      unauthorizedStreak = 0;
    }
    if (code !== undefined) {
      reconnectWithBackoff();
    }
  };

  const onServiceError = (payload: unknown) => {
    const parsed = errorPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      return;
    }
    const { channel, code } = parsed.data;
    if (channel !== undefined) {
      channels.onChannelError(channel, code);
      return;
    }
    if (code === RealtimeErrorCode.TokenExpired) {
      discardHeld();
      socket?.disconnect();
      reconnectAfter(0);
    }
  };

  const onConnect = () => {
    unauthorizedStreak = 0;
    connectedAt = now();
    clearReconnect();
    channels.onConnect();
    if (handshakeLifetime !== undefined) {
      refresher.start(handshakeLifetime);
    }
  };

  const onDisconnect = (reason: unknown) => {
    if (
      connectedAt !== undefined &&
      now() - connectedAt >= SIGNAL_FLOOD_WINDOW_MS
    ) {
      reconnectAttempt = 0;
    }
    connectedAt = undefined;
    refresher.stop();
    channels.onDisconnect();
    if (closed) {
      return;
    }
    status.set(everOpen ? RealtimeStatus.Degraded : RealtimeStatus.Connecting);
    if (reason === SERVER_DISCONNECT_REASON) {
      reconnectWithBackoff();
    }
  };

  const onDrain = (payload: unknown) => {
    const parsed = drainPayloadSchema.safeParse(payload);
    if (closed || !parsed.success) {
      return;
    }
    socket?.disconnect();
    reconnectAfter(parsed.data.afterMs);
  };

  const attach = (owned: RealtimeSocket) => {
    const on = (event: string, handler: (...args: unknown[]) => void) => {
      owned.on(event, (...args) => {
        if (owned === socket) {
          handler(...args);
        }
      });
    };
    on("connect", onConnect);
    on(RealtimeEvent.Welcome, () => {
      everOpen = true;
      status.set(RealtimeStatus.Open);
    });
    on("disconnect", onDisconnect);
    on("connect_error", (error) => {
      if (!closed) {
        onConnectError(readHandshakeErrorCode(error));
      }
    });
    owned.io.on("reconnect_attempt", () => {
      if (owned === socket && !closed && everOpen) {
        status.set(RealtimeStatus.Degraded);
      }
    });
    on(RealtimeEvent.Drain, onDrain);
    on(RealtimeEvent.Error, onServiceError);
    on(RealtimeEvent.Signal, channels.onSignal);
    on(RealtimeEvent.Resync, channels.onResync);
  };

  const openSocket = (url: string, fetched: FetchedToken) => {
    const previous = socket;
    socket = undefined;
    previous?.disconnect();
    clearReconnect();
    held = fetched;
    heldOpenedSocket = true;
    socketUrl = url;
    const created = createSocket(url, realtimeSocketOptions(auth));
    socket = created;
    attach(created);
    created.connect();
  };

  start();

  return {
    join: (channel, listener) => {
      if (closed) {
        listener.onError?.(closedWith);
        const poll = startListenerPoll(listener, false);
        return () => poll?.stop();
      }
      return channels.join(channel, listener);
    },
    status: status.get,
    onStatus: status.subscribe,
    close,
  };
}

type FetchedToken = {
  issued: IssuedRealtimeToken;
  receivedAt: number;
};

const MAX_UNAUTHORIZED_STREAK = 2;

const SERVER_DISCONNECT_REASON = "io server disconnect";

function toServiceUrl(value: unknown): string | undefined {
  const parsed = realtimeServiceUrlSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
const handshakeErrorSchema = z.object({
  data: z.object({ code: z.string().min(1) }),
});

function readHandshakeErrorCode(
  error: unknown
): RealtimeErrorCodeValue | undefined {
  const parsed = handshakeErrorSchema.safeParse(error);
  return parsed.success
    ? toRealtimeErrorCode(parsed.data.data.code)
    : undefined;
}
