import {
  keys,
  otlpTracesEndpointSchema,
  otlpTracesHeadersSchema,
} from "../keys";
import { isLoopbackUrl } from "../loopback-url";

export const TracingDisabledReason = {
  ExplicitlyDisabled: "explicitly_disabled",
  /**
   * No credential, and the endpoint is not a loopback collector that
   * authenticates the export itself — nothing would authenticate it. The
   * credential is `DD_API_KEY` for `DD_OTLP_TRACES_ENDPOINT`, and
   * `OTEL_EXPORTER_OTLP_TRACES_HEADERS` or `OTEL_EXPORTER_OTLP_HEADERS` for
   * `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`.
   */
  MissingApiKey: "missing_api_key",

  MissingEndpoint: "missing_endpoint",
  /**
   * ISS-14430: `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`,
   * `OTEL_EXPORTER_OTLP_TRACES_HEADERS` or `OTEL_EXPORTER_OTLP_HEADERS` is
   * malformed, or either headers variable is set without the endpoint (the
   * exporter would otherwise send them to the Datadog intake).
   */
  InvalidConfig: "invalid_config",

  NotDeployed: "not_deployed",

  InitFailed: "init_failed",
} as const;
export type TracingDisabledReason =
  (typeof TracingDisabledReason)[keyof typeof TracingDisabledReason];

export type TracingConfig =
  | {
      enabled: true;
      endpoint: string;
      /** Sent with every export; empty when a loopback collector sidecar authenticates it. */
      headers: Record<string, string>;
      service: string;
      env: string;
      sampleRate: number;
    }
  | { enabled: false; reason: TracingDisabledReason };

const DEFAULT_SAMPLE_RATE = 0.1;
const MIN_SAMPLE_RATE = 0;
const MAX_SAMPLE_RATE = 1;

const TRUTHY_FLAG_VALUES = new Set(["1", "true"]);

/** Datadog's OTLP intake authenticates with this header, not a bearer token. */
const DATADOG_API_KEY_HEADER = "dd-api-key";

function readEnv(name: string): string | undefined {
  const value = process.env[name];
  return value !== undefined && value.length > 0 ? value : undefined;
}

function loadDatadogIdentity(): {
  apiKey: string | undefined;
  service: string;
  env: string;
} {
  try {
    const env = keys();
    return {
      apiKey: env.DD_API_KEY,
      service: env.DD_SERVICE ?? "cl-unknown",
      env: env.DD_ENV ?? process.env.NODE_ENV ?? "development",
    };
  } catch {
    return {
      apiKey: readEnv("DD_API_KEY"),
      service: readEnv("DD_SERVICE") ?? "cl-unknown",
      env: readEnv("DD_ENV") ?? process.env.NODE_ENV ?? "development",
    };
  }
}

export function resolveTracesEndpoint(): string | undefined {
  return readEnv("DD_OTLP_TRACES_ENDPOINT");
}

export function resolveSampleRate(): number {
  const raw = readEnv("DD_TRACE_SAMPLE_RATE");
  if (raw === undefined) {
    return DEFAULT_SAMPLE_RATE;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_SAMPLE_RATE;
  }
  return Math.min(MAX_SAMPLE_RATE, Math.max(MIN_SAMPLE_RATE, parsed));
}

export function resolveTracingConfig(): TracingConfig {
  if (TRUTHY_FLAG_VALUES.has(process.env.DD_TRACING_DISABLED ?? "")) {
    return { enabled: false, reason: TracingDisabledReason.ExplicitlyDisabled };
  }

  const deployed =
    Boolean(process.env.VERCEL) ||
    TRUTHY_FLAG_VALUES.has(process.env.DD_TRACING_ENABLED ?? "");
  if (!deployed) {
    return { enabled: false, reason: TracingDisabledReason.NotDeployed };
  }

  const identity = loadDatadogIdentity();
  const destination = resolveExportDestination(identity.apiKey);
  if ("reason" in destination) {
    return { enabled: false, reason: destination.reason };
  }

  return {
    enabled: true,
    endpoint: destination.endpoint,
    headers: destination.headers,
    service: identity.service,
    env: identity.env,
    sampleRate: resolveSampleRate(),
  };
}

type ExportDestination =
  | { endpoint: string; headers: Record<string, string> }
  | { reason: TracingDisabledReason };

/**
 * ISS-14430: the standard OpenTelemetry variables name a generic OTLP
 * destination, and when any of them is set they decide it. The Datadog pair
 * is read only when all are unset, so a deployment that sets none exports
 * exactly as before. `DD_API_KEY` is never sent to a generic destination.
 */
function resolveExportDestination(
  apiKey: string | undefined
): ExportDestination {
  const rawEndpoint = readEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT");
  const rawHeaders = readEnv("OTEL_EXPORTER_OTLP_TRACES_HEADERS");
  const rawSharedHeaders = readEnv("OTEL_EXPORTER_OTLP_HEADERS");
  if (
    rawEndpoint === undefined &&
    rawHeaders === undefined &&
    rawSharedHeaders === undefined
  ) {
    return resolveDatadogDestination(apiKey);
  }

  const endpoint = otlpTracesEndpointSchema.safeParse(rawEndpoint);
  const headers = otlpTracesHeadersSchema.optional().safeParse(rawHeaders);
  const sharedHeaders = otlpTracesHeadersSchema
    .optional()
    .safeParse(rawSharedHeaders);
  if (!(endpoint.success && headers.success && sharedHeaders.success)) {
    return { reason: TracingDisabledReason.InvalidConfig };
  }
  // The exporter merges OTEL_EXPORTER_OTLP_HEADERS under the traces headers
  // on every export (getStaticHeadersFromEnv, @opentelemetry/otlp-exporter-base
  // 0.222.0), so the set it sends is this one.
  const sent = { ...sharedHeaders.data, ...headers.data };
  if (Object.keys(sent).length === 0 && !isLoopbackUrl(endpoint.data)) {
    return { reason: TracingDisabledReason.MissingApiKey };
  }
  return { endpoint: endpoint.data, headers: sent };
}

function resolveDatadogDestination(
  apiKey: string | undefined
): ExportDestination {
  const endpoint = resolveTracesEndpoint();
  if (endpoint !== undefined && isLoopbackUrl(endpoint)) {
    return { endpoint, headers: {} };
  }
  if (apiKey === undefined) {
    return { reason: TracingDisabledReason.MissingApiKey };
  }
  if (endpoint === undefined) {
    return { reason: TracingDisabledReason.MissingEndpoint };
  }
  return { endpoint, headers: { [DATADOG_API_KEY_HEADER]: apiKey } };
}
