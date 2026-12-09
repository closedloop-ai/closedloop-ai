import type { Server as HttpServer } from "node:http";
import { log } from "@repo/observability/log";
import { Server } from "socket.io";
import { parsePositiveEnvMs } from "./parse-env.js";

export const PING_INTERVAL_MS = 25_000;

export const DEFAULT_PING_TIMEOUT_MS = 60_000;

export const MIN_PING_TIMEOUT_MS = 2 * PING_INTERVAL_MS;

export const PING_TIMEOUT_MS = resolvePingTimeoutMs();

const LOCALHOST_ORIGIN_REGEX = /^http:\/\/localhost:\d+$/;

export function isAllowedSocketOrigin(origin: string | undefined): boolean {
  if (!origin) {
    return true;
  }
  return (
    process.env.NODE_ENV !== "production" && LOCALHOST_ORIGIN_REGEX.test(origin)
  );
}

export function createSocketServer(httpServer: HttpServer): Server {
  return new Server(httpServer, {
    transports: ["websocket"],
    pingInterval: PING_INTERVAL_MS,
    pingTimeout: PING_TIMEOUT_MS,
    cors: {
      origin: (origin, callback) =>
        callback(null, isAllowedSocketOrigin(origin)),
      credentials: true,
    },
  });
}

function resolvePingTimeoutMs(): number {
  const configuredMs = parsePositiveEnvMs(
    "RELAY_PING_TIMEOUT_MS",
    DEFAULT_PING_TIMEOUT_MS
  );
  if (configuredMs >= MIN_PING_TIMEOUT_MS) {
    return configuredMs;
  }
  log.warn(
    `RELAY_PING_TIMEOUT_MS is below the ${MIN_PING_TIMEOUT_MS}ms floor, raising it`,
    { value: String(configuredMs), floorMs: MIN_PING_TIMEOUT_MS }
  );
  return MIN_PING_TIMEOUT_MS;
}
