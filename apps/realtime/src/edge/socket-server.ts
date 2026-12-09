import type { Server as HttpServer } from "node:http";
import { log } from "@repo/observability/log";
import { REALTIME_SOCKET_PATH } from "@repo/realtime-contract/protocol";
import type { RealtimeTokenClaims } from "@repo/realtime-contract/token";
import { type DefaultEventsMap, Server, type Socket } from "socket.io";
import { maxPacketBytesAcrossClasses } from "../classes/registry";

export const PING_INTERVAL_MS = 25_000;
export const DEFAULT_PING_TIMEOUT_MS = 60_000;
export const MIN_PING_TIMEOUT_MS = 2 * PING_INTERVAL_MS;

export const PING_TIMEOUT_CLAMPED_EVENT = "realtime.ping_timeout_clamped";

export type RealtimeSocketData = {
  claims: RealtimeTokenClaims;
  clientVersion: string;
};

export type RealtimeServer = Server<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  RealtimeSocketData
>;

export type RealtimeSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  RealtimeSocketData
>;

export type RealtimeSocketServerOptions = {
  pingTimeoutMs: number | undefined;
  allowedOrigins: readonly string[];
};

export function createRealtimeSocketServer(
  httpServer: HttpServer,
  options: RealtimeSocketServerOptions
): RealtimeServer {
  const { allowedOrigins } = options;
  return new Server(httpServer, {
    path: REALTIME_SOCKET_PATH,
    serveClient: false,
    transports: ["websocket"],
    pingInterval: PING_INTERVAL_MS,
    pingTimeout: resolvePingTimeoutMs(options.pingTimeoutMs),
    maxHttpBufferSize: maxPacketBytesAcrossClasses(),
    cors: {
      origin: (origin, callback) =>
        callback(null, isAllowedOrigin(origin, allowedOrigins)),
    },
    allowRequest: (req, callback) => {
      const { origin } = req.headers;
      const allowed = isAllowedOrigin(origin, allowedOrigins);
      if (!allowed) {
        log.warn("Realtime refused a browser origin", {
          event: ORIGIN_REFUSED_EVENT,
          origin: origin?.slice(0, MAX_LOGGED_ORIGIN_LENGTH),
        });
      }
      callback(null, allowed);
    },
  });
}

export function resolvePingTimeoutMs(configuredMs: number | undefined): number {
  const value = configuredMs ?? DEFAULT_PING_TIMEOUT_MS;
  const clamped = Math.min(
    Math.max(value, MIN_PING_TIMEOUT_MS),
    MAX_PING_TIMEOUT_MS
  );
  if (clamped === value) {
    return value;
  }
  log.warn(
    `REALTIME_PING_TIMEOUT_MS is outside ${MIN_PING_TIMEOUT_MS}..${MAX_PING_TIMEOUT_MS}ms, using ${clamped}ms`,
    {
      event: PING_TIMEOUT_CLAMPED_EVENT,
      value,
      floorMs: MIN_PING_TIMEOUT_MS,
      ceilingMs: MAX_PING_TIMEOUT_MS,
    }
  );
  return clamped;
}

export function isAllowedOrigin(
  origin: string | undefined,
  allowedOrigins: readonly string[]
): boolean {
  return origin === undefined || allowedOrigins.includes(origin);
}

export const MAX_PING_TIMEOUT_MS = 2_147_483_647 - PING_INTERVAL_MS;

export const ORIGIN_REFUSED_EVENT = "realtime.origin_refused";

const MAX_LOGGED_ORIGIN_LENGTH = 256;
