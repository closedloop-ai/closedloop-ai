import { z } from "zod";

export const DbHostTelemetryRefusalReason = {
  NotAnObject: "not_an_object",
  InvalidSeverity: "invalid_severity",
  MissingCategory: "missing_category",
  MissingMessage: "missing_message",
  UnknownShape: "unknown_shape",
} as const;

export type DbHostTelemetryRefusalReason =
  (typeof DbHostTelemetryRefusalReason)[keyof typeof DbHostTelemetryRefusalReason];

export const dbHostTelemetryRefusedDiagnosticsSchema = z
  .object({ reason: z.enum(Object.values(DbHostTelemetryRefusalReason)) })
  .strip()
  .optional();
