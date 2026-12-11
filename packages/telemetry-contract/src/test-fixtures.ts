import { TelemetryAttribute } from "./attributes";
import { TelemetrySchemaName } from "./schema-name";
import { SpanKind, SpanStatusCode } from "./span";

export function appPayload(overrides: Record<string, unknown> = {}) {
  return {
    [TelemetryAttribute.AppInstallationId]: "install_0123456789abcdef",
    [TelemetryAttribute.DeploymentEnvironmentName]: "desktop-local",
    [TelemetryAttribute.AppOperatingMode]: "single_player",
    [TelemetryAttribute.AppLifecycleEvent]: "start",
    ...overrides,
  };
}

export function spanPayload(overrides: Record<string, unknown> = {}) {
  return {
    [TelemetryAttribute.HttpRequestMethod]: "GET",
    [TelemetryAttribute.HttpResponseStatusCode]: 200,
    [TelemetryAttribute.UrlPath]: "/ok",
    [TelemetryAttribute.DurationMs]: 1,
    ...overrides,
  };
}

export function spanEnvelopePayload(overrides: Record<string, unknown> = {}) {
  return {
    trace_id: "0123456789abcdef0123456789abcdef",
    span_id: "0123456789abcdef",
    name: "http.request",
    kind: SpanKind.Internal,
    status: {
      code: SpanStatusCode.Ok,
    },
    duration_ms: 1,
    schema_name: TelemetrySchemaName.Span,
    attributes: spanPayload(),
    ...overrides,
  };
}

export function genAiPayload(overrides: Record<string, unknown> = {}) {
  return {
    [TelemetryAttribute.GenAiRequestModel]: "gpt-5",
    ...overrides,
  };
}

export function syncPayload(overrides: Record<string, unknown> = {}) {
  return {
    [TelemetryAttribute.SyncEvent]: "batch",
    [TelemetryAttribute.SyncOutcome]: "success",
    [TelemetryAttribute.SyncPayloadBytes]: 128,
    [TelemetryAttribute.SyncLatencyMs]: 12.5,
    ...overrides,
  };
}

export function permissionPayload(overrides: Record<string, unknown> = {}) {
  return {
    [TelemetryAttribute.GenAiPermissionDecision]: "allow",
    [TelemetryAttribute.GenAiPermissionSource]: "config",
    ...overrides,
  };
}

export function ipcPayload(overrides: Record<string, unknown> = {}) {
  return {
    ...ipcHandlerMeasuredDimensions(),
    [TelemetryAttribute.IpcSessionCount]: 1280,
    ...overrides,
  };
}

function ipcHandlerMeasuredDimensions() {
  return {
    [TelemetryAttribute.IpcOperation]: "list",
    [TelemetryAttribute.DurationMs]: 42,
    [TelemetryAttribute.IpcMatchedCount]: 250,
    [TelemetryAttribute.IpcPayloadBytes]: 2048,
    [TelemetryAttribute.IpcQueryExecution]: "hydrated_fallback",
    [TelemetryAttribute.IpcQuerySource]: "canonical",
    [TelemetryAttribute.IpcResultCount]: 25,
    [TelemetryAttribute.IpcScannedCount]: 500,
  };
}

export function ipcPayloadWithoutSessionCount(
  overrides: Record<string, unknown> = {}
) {
  return {
    ...ipcHandlerMeasuredDimensions(),
    ...overrides,
  };
}
