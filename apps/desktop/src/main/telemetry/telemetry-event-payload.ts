import { z } from "zod";
import {
  DbHostTelemetryRefusalReason,
  type TelemetryDiagnostics,
  type TelemetryEventPayload,
  type TelemetrySeverity,
} from "./telemetry-protocol.js";

const TELEMETRY_SEVERITY_MEMBERS: Record<TelemetrySeverity, true> = {
  info: true,
  warn: true,
  error: true,
};

export function isTelemetrySeverity(
  value: unknown
): value is TelemetrySeverity {
  return (
    typeof value === "string" &&
    Object.hasOwn(TELEMETRY_SEVERITY_MEMBERS, value)
  );
}

type PrimitiveDiagnosticsKey = {
  [K in keyof TelemetryDiagnostics]-?: NonNullable<
    TelemetryDiagnostics[K]
  > extends string | number
    ? K
    : never;
}[keyof TelemetryDiagnostics];

const PRIMITIVE_DIAGNOSTICS_VALIDATORS: Record<
  PrimitiveDiagnosticsKey,
  z.ZodTypeAny
> = {
  exitCode: z.number().optional(),
  logTail: z.string().optional(),
  stderrTail: z.string().optional(),
  exitSignal: z.string().optional(),
  elapsedMs: z.number().optional(),
  stdoutBytes: z.number().optional(),
  abortReason: z.string().optional(),
  diagnosticsVersion: z.number().optional(),
  errorStack: z.string().optional(),
};

const telemetryDiagnosticsBoundarySchema = z.looseObject(
  PRIMITIVE_DIAGNOSTICS_VALIDATORS
);

export function classifyTelemetryEventPayloadRefusal(
  value: unknown
): DbHostTelemetryRefusalReason | undefined {
  if (typeof value !== "object" || value === null) {
    return DbHostTelemetryRefusalReason.NotAnObject;
  }
  const candidate = value as {
    severity?: unknown;
    category?: unknown;
    message?: unknown;
    diagnostics?: unknown;
  };
  if (!isTelemetrySeverity(candidate.severity)) {
    return DbHostTelemetryRefusalReason.InvalidSeverity;
  }
  if (
    typeof candidate.category !== "string" ||
    candidate.category.length === 0
  ) {
    return DbHostTelemetryRefusalReason.MissingCategory;
  }
  if (typeof candidate.message !== "string") {
    return DbHostTelemetryRefusalReason.MissingMessage;
  }
  if (
    candidate.diagnostics !== undefined &&
    !telemetryDiagnosticsBoundarySchema.safeParse(candidate.diagnostics).success
  ) {
    return DbHostTelemetryRefusalReason.UnknownShape;
  }
  return undefined;
}

export function isTelemetryEventPayload(
  value: unknown
): value is TelemetryEventPayload {
  return classifyTelemetryEventPayloadRefusal(value) === undefined;
}
