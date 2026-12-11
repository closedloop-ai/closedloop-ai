import { EventEmitter } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { DESKTOP_POP_HEADER_NAMES } from "@repo/api/src/types/api-key";
import { RELAY_PRESENCE_HEARTBEAT_INTERVAL_MS } from "@repo/api/src/types/relay-heartbeat";
import { log } from "@repo/observability/log";
import { redactGatewaySessionId } from "@repo/observability/redact-correlation";
import { flushLogsWithDeadline } from "@repo/observability/shutdown";
import {
  ConnectionState,
  emitProtocolMetric,
  type ProtocolMetric,
} from "@repo/observability/telemetry/metrics";
import { ORIGIN } from "@repo/observability/telemetry/origin";
import { ErrorClass } from "@repo/observability/telemetry/schema";
import { TelemetryCategory } from "@repo/observability/telemetry/telemetry-category";
import type { Socket } from "socket.io";
import {
  attachEngineConnectionErrorLogging,
  attachHttpServerErrorLogging,
  attachSocketErrorLogging,
} from "./error-listeners.js";
import { jsonResponse, parseRequestUrl } from "./http-io.js";
import { registerKeylessTelemetryNamespace } from "./keyless-otlp-ingress.js";
import { parseOptionalBoundedEnvInt, parsePositiveEnvMs } from "./parse-env.js";
import {
  forwardPresence,
  registerPresenceHandler,
} from "./presence-forward.js";
import {
  INTERNAL_API_SECRET,
  RELAY_PORT,
  VERCEL_API_URL,
} from "./relay-env.js";
import { emitHelloInternalErrorNack, emitSocketEvents } from "./socket-emit.js";
import { createSocketServer } from "./socket-server.js";
import { type DesktopPopHeaders, forwardSocketEvent } from "./vercel-client.js";
import {
  startWorkerHeartbeat,
  type WorkerContext,
} from "./worker-heartbeat.js";
import {
  cleanupOldWorker,
  disposeWorkerTimers,
  drainPendingBuffer,
  socketToTarget,
  workersByTargetId,
} from "./worker-registry.js";

if (!Number.isInteger(RELAY_PORT) || RELAY_PORT < 1 || RELAY_PORT > 65_535) {
  log.error("Invalid RELAY_PORT");
  process.exit(1);
}
const HEARTBEAT_DEGRADED_THRESHOLD_MS = parsePositiveEnvMs(
  "HEARTBEAT_DEGRADED_THRESHOLD_MS",
  RELAY_PRESENCE_HEARTBEAT_INTERVAL_MS * 2
);

if (!INTERNAL_API_SECRET) {
  log.error("INTERNAL_API_SECRET is required");
  process.exit(1);
}

if (!VERCEL_API_URL) {
  log.error("CLOSEDLOOP_API_URL is required");
  process.exit(1);
}

function safeEmitConnectionStateCount(
  metric: Extract<ProtocolMetric, { metric: "connection_state_count" }>
): void {
  try {
    emitProtocolMetric(metric);
  } catch (error) {
    log.warn("ConnectionStateCountEmitFailed", {
      targetId: metric.computeTargetId,
      state: metric.state,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function emitConnectionState(
  state: ConnectionState,
  targetId: string,
  gatewaySessionId: string | null | undefined
): void {
  safeEmitConnectionStateCount({
    metric: "connection_state_count",
    state,
    count: 1,
    computeTargetId: targetId,
    gatewaySessionId: gatewaySessionId ?? undefined,
    timestamp: new Date().toISOString(),
  });
}

function extractDesktopPopHeaders(
  headers: IncomingHttpHeaders
): DesktopPopHeaders {
  const result: DesktopPopHeaders = {};
  for (const headerName of DESKTOP_POP_HEADER_NAMES) {
    const value = getHeaderValue(headers, headerName);
    if (value) {
      result[headerName] = value;
    }
  }
  return result;
}

function getHeaderValue(
  headers: IncomingHttpHeaders,
  headerName: string
): string | undefined {
  const headerValue = headers[headerName] ?? headers[headerName.toLowerCase()];
  const value = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  return typeof value === "string" && value.trim().length > 0
    ? value
    : undefined;
}

let connectCount = 0;
let disconnectCount = 0;
let reconnectCount = 0;
export const lastHeartbeatAckAt = new Map<string, number>();
const server = createServer((req, res) => {
  const url = parseRequestUrl(req);
  if (!url) {
    jsonResponse(res, 400, { error: "Invalid request" });
    return;
  }

  if (url.pathname === "/health" && req.method === "GET") {
    jsonResponse(res, 200, {
      status: "ok",
      uptime: process.uptime(),
      connectedWorkers: workersByTargetId.size,
    });
    return;
  }

  jsonResponse(res, 404, { error: "Not found" });
});

attachHttpServerErrorLogging(server);

const io = createSocketServer(server);

attachEngineConnectionErrorLogging(io);

registerKeylessTelemetryNamespace(io, {
  collectorUrl: process.env.RELAY_OTLP_COLLECTOR_URL,
  allowPrivateCollector:
    process.env.RELAY_OTLP_ALLOW_PRIVATE_COLLECTOR_URL === "true",
  isProduction: process.env.NODE_ENV === "production",
  maxInflightExports: parseOptionalBoundedEnvInt(
    "RELAY_OTLP_MAX_INFLIGHT_EXPORTS",
    1
  ),
  maxConnections: parseOptionalBoundedEnvInt("RELAY_OTLP_MAX_CONNECTIONS", 1),
  trustedProxyHops: parseOptionalBoundedEnvInt(
    "RELAY_OTLP_TRUSTED_PROXY_HOPS",
    0
  ),
});

const namespace = io.of("/desktop-gateway");

namespace.use((socket, next) => {
  let apiKey: string | null = null;
  const authFields = socket.handshake.auth ?? {};
  log.info("Socket auth middleware: handshake received", {
    socketId: socket.id,
    hasAuthToken: typeof authFields.token === "string",
    hasAuthApiKey: typeof authFields.apiKey === "string",
    hasAuthHeader: typeof socket.handshake.headers.authorization === "string",
    authKeys: Object.keys(authFields),
  });

  if (typeof authFields.token === "string") {
    apiKey = authFields.token;
  } else if (typeof authFields.apiKey === "string") {
    apiKey = authFields.apiKey;
  }
  if (!apiKey) {
    const authHeader = socket.handshake.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      apiKey = authHeader.slice(7).trim();
    }
  }

  if (!apiKey) {
    log.warn("Socket auth middleware: no API key found in handshake", {
      socketId: socket.id,
      errorClass: ErrorClass.Connection,
    });
    next(new Error("Unauthorized"));
    return;
  }

  log.info("Socket auth middleware: extracted API key, validating via API", {
    socketId: socket.id,
    hasApiKey: Boolean(apiKey),
    vercelUrl: VERCEL_API_URL,
  });

  forwardSocketEvent("_relay.validate", {
    apiKey,
    desktopPopHeaders: extractDesktopPopHeaders(socket.handshake.headers),
  })
    .then((result) => {
      log.info("Socket auth middleware: validation response", {
        socketId: socket.id,
        disconnect: result.disconnect,
        emitCount: result.emit.length,
        emitEvents: result.emit.map((e) => e.event),
      });

      if (result.disconnect || result.emit.length === 0) {
        log.warn("Socket auth middleware: validation rejected", {
          socketId: socket.id,
          disconnect: result.disconnect,
          emitCount: result.emit.length,
          errorClass: ErrorClass.Connection,
        });
        next(new Error("Unauthorized"));
        return;
      }

      const authPayload = result.emit[0].payload as {
        organizationId: string;
        userId: string;
      };
      log.info("Socket auth middleware: authenticated", {
        socketId: socket.id,
        organizationId: authPayload.organizationId,
        userId: authPayload.userId,
      });
      socket.data.auth = authPayload;
      log.info("Connection socket accepted", {
        category: TelemetryCategory.ConnectionSocketAccepted,
        socketId: socket.id,
        organizationId: authPayload.organizationId,
      });
      next();
    })
    .catch((error) => {
      log.error("Socket auth middleware: validation threw", {
        socketId: socket.id,
        errorClass: ErrorClass.Connection,
        error,
      });
      next(new Error("Unauthorized"));
    });
});

function cleanupExistingWorker(
  targetId: string,
  socket: Socket,
  gatewaySessionId?: string
): void {
  const existingWorker = workersByTargetId.get(targetId);
  if (!existingWorker || existingWorker.socket.id === socket.id) {
    return;
  }

  disposeWorkerTimers(existingWorker);
  emitConnectionState(
    ConnectionState.Disconnected,
    targetId,
    existingWorker.gatewaySessionId
  );
  socketToTarget.delete(existingWorker.socket.id);
  log.info("Connection reconnecting", {
    category: TelemetryCategory.ConnectionReconnecting,
    computeTargetId: targetId,
    gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
    socketId: socket.id,
    previousSocketId: existingWorker.socket.id,
  });
  reconnectCount += 1;
  emitProtocolMetric({
    metric: "reconnect_frequency",
    origin: ORIGIN,
    count: reconnectCount,
    computeTargetId: targetId,
    gatewaySessionId: gatewaySessionId ?? undefined,
    timestamp: new Date().toISOString(),
  });
}

function registerWorker(
  socket: Socket,
  targetId: string,
  auth: { organizationId: string; userId: string; clerkUserId?: string },
  gatewaySessionId?: string,
  helloGatewayId?: string
): void {
  cleanupOldWorker(socket, targetId, lastHeartbeatAckAt);
  cleanupExistingWorker(targetId, socket, gatewaySessionId);

  const workerContext: WorkerContext = {
    socket,
    targetId,
    organizationId: auth.organizationId,
    userId: auth.userId,
    heartbeatTimer: null,
    degradedTimer: null,
    wasDegraded: false,
    gatewaySessionId,
    helloGatewayId,
  };

  const heartbeatTimer = startWorkerHeartbeat({
    workerContext,
    targetId,
    gatewaySessionId,
    lastHeartbeatAckAt,
    intervalMs: RELAY_PRESENCE_HEARTBEAT_INTERVAL_MS,
    degradedThresholdMs: HEARTBEAT_DEGRADED_THRESHOLD_MS,
    sendPresence: () =>
      forwardPresence(socket, auth, targetId, gatewaySessionId, helloGatewayId),
    isStillCurrentWorker: () =>
      workersByTargetId.get(targetId) === workerContext && socket.connected,
    emitConnectionState,
  });

  workerContext.heartbeatTimer = heartbeatTimer;

  const isTakeover =
    workersByTargetId.has(targetId) &&
    workersByTargetId.get(targetId)?.socket.id !== socket.id;
  const isFirstRegistration = !workersByTargetId.has(targetId) || isTakeover;

  const displaced = workersByTargetId.get(targetId);
  if (displaced !== workerContext) {
    disposeWorkerTimers(displaced);
  }
  workersByTargetId.set(targetId, workerContext);
  socketToTarget.set(socket.id, targetId);

  const pending = socket.data.pendingBuffer;
  if (pending && pending.length > 0) {
    socket.data.pendingBuffer = [];
    for (const { event, args } of pending) {
      EventEmitter.prototype.emit.call(socket, event, ...args);
    }
  }

  if (isFirstRegistration) {
    emitConnectionState(ConnectionState.Online, targetId, gatewaySessionId);
  }

  log.info("Worker registered", {
    socketId: socket.id,
    targetId,
    gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
    organizationId: auth.organizationId,
    userId: auth.userId,
  });
}

namespace.on("connection", (socket) => {
  const auth = socket.data.auth as {
    organizationId: string;
    userId: string;
    clerkUserId?: string;
  };

  connectCount += 1;
  emitProtocolMetric({
    metric: "connection_churn_rate",
    origin: ORIGIN,
    count: connectCount,
    timestamp: new Date().toISOString(),
  });

  log.info("Worker socket connected", {
    socketId: socket.id,
    organizationId: auth.organizationId,
    userId: auth.userId,
    transport: socket.conn.transport.name,
  });

  attachSocketErrorLogging(socket, {
    organizationId: auth.organizationId,
    userId: auth.userId,
  });

  socket.data.pendingBuffer = [];

  socket.on("desktop.hello", async (payload: unknown) => {
    log.info("Received desktop.hello", {
      socketId: socket.id,
      organizationId: auth.organizationId,
      userId: auth.userId,
    });

    try {
      const result = await forwardSocketEvent("desktop.hello", payload, auth);

      if (result.disconnect) {
        log.warn("desktop.hello rejected by API, disconnecting", {
          socketId: socket.id,
          emitEvents: result.emit.map((e) => e.event),
        });
        emitSocketEvents(socket, result.emit);
        drainPendingBuffer(socket);
        socket.disconnect(true);
        return;
      }

      if (result.forwardFailed) {
        log.error("desktop.hello forward failed, disconnecting", {
          socketId: socket.id,
          organizationId: auth.organizationId,
          userId: auth.userId,
          errorClass: ErrorClass.Connection,
        });
        emitHelloInternalErrorNack(socket);
        drainPendingBuffer(socket);
        socket.disconnect(true);
        return;
      }

      if (!socket.connected) {
        return;
      }

      const gatewaySessionId = result.gatewaySessionId;

      if (result.targetId) {
        registerWorker(
          socket,
          result.targetId,
          auth,
          gatewaySessionId,
          result.helloGatewayId
        );
      } else {
        drainPendingBuffer(socket);
      }

      log.info("desktop.hello processed", {
        socketId: socket.id,
        targetId: result.targetId,
        gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
        emitCount: result.emit.length,
        events: result.emit.map((e) => e.event),
      });

      emitSocketEvents(socket, result.emit);
    } catch (error) {
      log.error("Failed processing desktop.hello", {
        socketId: socket.id,
        organizationId: auth.organizationId,
        userId: auth.userId,
        error,
      });
      emitHelloInternalErrorNack(socket);
      drainPendingBuffer(socket);
      socket.disconnect(true);
    }
  });

  registerPresenceHandler(socket, auth);

  socket.on("disconnect", (reason: string) => {
    const targetId = socketToTarget.get(socket.id);
    socketToTarget.delete(socket.id);

    if (targetId) {
      const worker = workersByTargetId.get(targetId);
      const isCurrentOwner = worker?.socket.id === socket.id;
      if (isCurrentOwner) {
        const gatewaySessionId = worker.gatewaySessionId;
        disposeWorkerTimers(worker);
        workersByTargetId.delete(targetId);
        lastHeartbeatAckAt.delete(targetId);

        disconnectCount += 1;
        emitProtocolMetric({
          metric: "connection_churn_rate",
          origin: ORIGIN,
          count: disconnectCount,
          computeTargetId: targetId,
          gatewaySessionId: gatewaySessionId ?? undefined,
          timestamp: new Date().toISOString(),
        });

        emitConnectionState(
          ConnectionState.Disconnected,
          targetId,
          gatewaySessionId
        );

        forwardSocketEvent(
          "disconnect",
          worker.helloGatewayId
            ? { gatewayId: worker.helloGatewayId }
            : undefined,
          auth,
          targetId,
          gatewaySessionId
        ).catch((error) => {
          log.error("Failed forwarding disconnect", {
            socketId: socket.id,
            targetId,
            gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
            organizationId: auth.organizationId,
            userId: auth.userId,
            errorClass: ErrorClass.Connection,
            error,
          });
        });

        log.info("Connection disconnected", {
          category: TelemetryCategory.ConnectionDisconnected,
          computeTargetId: targetId,
          gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
          reason,
        });
        log.info("Worker socket disconnected", {
          socketId: socket.id,
          targetId,
          gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
          organizationId: auth.organizationId,
          userId: auth.userId,
          reason,
        });
        return;
      }
    }

    log.info("Worker socket disconnected", {
      socketId: socket.id,
      targetId,
      organizationId: auth.organizationId,
      userId: auth.userId,
      reason,
    });
  });
});

let relayServerStarted = false;

export async function startRelayServer(host = "0.0.0.0"): Promise<void> {
  if (relayServerStarted || server.listening) {
    relayServerStarted = true;
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(RELAY_PORT, host);
  });

  relayServerStarted = true;
  log.info(`Relay server listening on port ${RELAY_PORT}`);
}

export async function stopRelayServer(): Promise<void> {
  if (!(relayServerStarted && server.listening)) {
    relayServerStarted = false;
    return;
  }

  await io.close();

  relayServerStarted = false;
}

async function handleShutdown(): Promise<void> {
  try {
    for (const [targetId, ctx] of workersByTargetId) {
      emitConnectionState(
        ConnectionState.Disconnected,
        targetId,
        ctx.gatewaySessionId
      );
    }
    workersByTargetId.clear();

    await flushLogsWithDeadline();
  } catch {}
  process.exit(0);
}

if (process.env.NODE_ENV !== "test") {
  startRelayServer().catch((error) => {
    log.error("Failed to start relay server", { error });
    process.exit(1);
  });

  process.once("SIGTERM", handleShutdown);
  process.once("SIGINT", handleShutdown);
}
