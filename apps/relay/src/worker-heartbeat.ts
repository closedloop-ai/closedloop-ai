import { log } from "@repo/observability/log";
import { redactGatewaySessionId } from "@repo/observability/redact-correlation";
import {
  ConnectionState,
  emitProtocolMetric,
} from "@repo/observability/telemetry/metrics";
import { ORIGIN } from "@repo/observability/telemetry/origin";
import { TelemetryCategory } from "@repo/observability/telemetry/telemetry-category";
import type { Socket } from "socket.io";

type WorkerContext = {
  socket: Socket;
  targetId: string;
  organizationId: string;
  userId: string;
  clerkUserId?: string;
  heartbeatTimer: ReturnType<typeof setInterval> | null;
  degradedTimer: ReturnType<typeof setTimeout> | null;
  wasDegraded: boolean;
  gatewaySessionId?: string;
  helloGatewayId?: string;
};

type StartWorkerHeartbeatOptions = {
  workerContext: WorkerContext;
  targetId: string;
  gatewaySessionId?: string;
  lastHeartbeatAckAt: Map<string, number>;
  intervalMs: number;
  degradedThresholdMs: number;
  sendPresence: () => Promise<unknown>;
  isStillCurrentWorker: () => boolean;
  emitConnectionState: (
    state: ConnectionState,
    targetId: string,
    gatewaySessionId: string | null | undefined
  ) => void;
};

function onHeartbeatAck(
  options: StartWorkerHeartbeatOptions,
  now: number
): void {
  const {
    workerContext,
    targetId,
    gatewaySessionId,
    lastHeartbeatAckAt,
    isStillCurrentWorker,
    emitConnectionState,
  } = options;

  if (!isStillCurrentWorker()) {
    return;
  }

  const prev = lastHeartbeatAckAt.get(targetId);
  lastHeartbeatAckAt.set(targetId, now);

  if (prev !== undefined) {
    emitProtocolMetric({
      metric: "heartbeat_freshness",
      origin: ORIGIN,
      value: now - prev,
      computeTargetId: targetId,
      gatewaySessionId: gatewaySessionId ?? undefined,
      timestamp: new Date(now).toISOString(),
    });
  }

  if (workerContext.degradedTimer !== null) {
    clearTimeout(workerContext.degradedTimer);
    workerContext.degradedTimer = null;
  }

  if (workerContext.wasDegraded) {
    emitConnectionState(ConnectionState.Online, targetId, gatewaySessionId);
    workerContext.wasDegraded = false;
  }
}

function onHeartbeatFailure(
  options: StartWorkerHeartbeatOptions,
  error: unknown,
  heartbeatFreshness: number,
  readFreshness: () => number
): void {
  const {
    workerContext,
    targetId,
    gatewaySessionId,
    degradedThresholdMs,
    isStillCurrentWorker,
    emitConnectionState,
  } = options;

  if (!isStillCurrentWorker()) {
    return;
  }

  log.error("Heartbeat failed", {
    targetId,
    gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
    error,
  });
  log.warn("Connection stale heartbeat", {
    category: TelemetryCategory.ConnectionStaleHeartbeat,
    computeTargetId: targetId,
    gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
    heartbeatFreshness,
  });

  workerContext.degradedTimer ??= setTimeout(() => {
    workerContext.degradedTimer = null;
    log.warn("Connection degraded", {
      category: TelemetryCategory.ConnectionDegraded,
      computeTargetId: targetId,
      gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
      heartbeatFreshness: readFreshness(),
    });
    emitConnectionState(ConnectionState.Degraded, targetId, gatewaySessionId);
    workerContext.wasDegraded = true;
  }, degradedThresholdMs);
}

export function startWorkerHeartbeat(
  options: StartWorkerHeartbeatOptions
): ReturnType<typeof setInterval> {
  let lastHeartbeatSuccess = Date.now();

  return setInterval(() => {
    const heartbeatSentAt = Date.now();
    options
      .sendPresence()
      .then(() => {
        const now = Date.now();
        lastHeartbeatSuccess = now;
        onHeartbeatAck(options, now);
      })
      .catch((error) => {
        onHeartbeatFailure(
          options,
          error,
          heartbeatSentAt - lastHeartbeatSuccess,
          () => Date.now() - lastHeartbeatSuccess
        );
      });
  }, options.intervalMs);
}

export type { WorkerContext };
