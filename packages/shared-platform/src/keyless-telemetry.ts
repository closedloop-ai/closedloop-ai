export const KEYLESS_TELEMETRY_CONTENT_TYPE = "application/x-protobuf";

export const KEYLESS_TELEMETRY_MAX_BODY_BYTES = 512 * 1024;

/** Bounded timeout for the relay → collector proxy fetch and the API route's PostHog and relay-host Collector forwards. */
export const KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS = 5000;

export const KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS = 30;

export const KeylessTelemetrySignal = {
  Traces: "traces",
  Metrics: "metrics",
  Logs: "logs",
} as const;

export type KeylessTelemetrySignal =
  (typeof KeylessTelemetrySignal)[keyof typeof KeylessTelemetrySignal];

const ACCEPTED_SIGNALS: readonly KeylessTelemetrySignal[] = [
  KeylessTelemetrySignal.Traces,
  KeylessTelemetrySignal.Metrics,
  KeylessTelemetrySignal.Logs,
];

export function isKeylessTelemetrySignal(
  value: unknown
): value is KeylessTelemetrySignal {
  return (
    typeof value === "string" &&
    ACCEPTED_SIGNALS.includes(value as KeylessTelemetrySignal)
  );
}

export function keylessTelemetrySignalPath(
  signal: KeylessTelemetrySignal
): string {
  return `/v1/${signal}`;
}

export const KeylessTelemetryRejectionReason = {
  InvalidRequest: "invalid_request",

  InvalidSession: "invalid_session",

  RateLimited: "rate_limited",

  AtCapacity: "at_capacity",

  PayloadTooLarge: "payload_too_large",

  UnsupportedSignal: "unsupported_signal",

  InvalidContentType: "invalid_content_type",

  RequestTimeout: "request_timeout",

  CollectorUnavailable: "collector_unavailable",

  OtlpRejected: "otlp_rejected",
} as const;

export type KeylessTelemetryRejectionReason =
  (typeof KeylessTelemetryRejectionReason)[keyof typeof KeylessTelemetryRejectionReason];

export const KEYLESS_TELEMETRY_API_ROUTE_PREFIX = "/desktop/otlp";
