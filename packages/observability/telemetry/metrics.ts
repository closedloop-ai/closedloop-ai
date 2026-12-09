import { log } from "../log";
import { redactGatewaySessionId } from "../redact-correlation";
import type { Origin } from "./origin";

export const ConnectionState = {
  Online: "online",
  Degraded: "degraded",
  Disconnected: "disconnected",
} as const;
export type ConnectionState =
  (typeof ConnectionState)[keyof typeof ConnectionState];

type ConnectionStateCountMetric = {
  metric: "connection_state_count";
  state: ConnectionState;
  count: 1;
  computeTargetId?: string;
  gatewaySessionId?: string;
  timestamp?: string;
};

type ProtocolBaseMetric = {
  metric:
    | "heartbeat_freshness"
    | "reconnect_frequency"
    | "connection_churn_rate";
  origin: Origin;
  value?: number;
  count?: number;
  computeTargetId?: string;
  gatewaySessionId?: string;
  timestamp?: string;
};

export type ProtocolMetric = ConnectionStateCountMetric | ProtocolBaseMetric;

export type DbPoolMetric =
  | DbPoolAcquireWaitMetric
  | DbPoolAcquireRefusedMetric
  | DbPoolStateMetric;

type DbPoolMetricCounters = {
  origin: Origin;
  poolMax: number;
  waitingCount: number;
  inUse: number;
  idle: number;
  total: number;
  timestamp?: string;
};

type DbPoolAcquireWaitMetric = DbPoolMetricCounters & {
  metric: "db_pool_acquire_wait";

  value: number;
  count?: never;

  saturated: boolean;

  permitQueued: boolean;
  /** The pool could not open new connections at some point during the wait. */
  unreachable: boolean;
  errorCode?: never;
};

type DbPoolAcquireRefusedMetric = Omit<
  DbPoolAcquireWaitMetric,
  "metric" | "errorCode"
> & {
  metric: "db_pool_acquire_refused";
  errorCode?: string;
};

type DbPoolStateMetric = DbPoolMetricCounters & {
  metric:
    | "db_pool_acquire_timeout"
    | "db_pool_checkout_duration"
    | "db_pool_wait_queue_depth"
    | "db_pool_in_use"
    | "db_pool_idle"
    | "db_pool_total";

  value?: number;

  count?: number;
  saturated?: never;
  permitQueued?: never;
  unreachable?: never;
  errorCode?: never;
};

export function emitTelemetryMetric<T extends { metric: string }>(
  metric: T
): void {
  const payload: Record<string, unknown> = {
    ...metric,
    _telemetryMetric: true,
  };
  if (typeof payload.gatewaySessionId === "string") {
    payload.gatewaySessionId = redactGatewaySessionId(payload.gatewaySessionId);
  }
  log.info(JSON.stringify(payload));
}

export function emitProtocolMetric(metric: ProtocolMetric): void {
  emitTelemetryMetric(metric);
}

export function emitDbPoolMetric(metric: DbPoolMetric): void {
  emitTelemetryMetric(metric);
}
