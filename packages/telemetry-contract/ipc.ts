import { z } from "zod";
import { DeadEndPhase } from "./app";
import { TelemetryAttribute } from "./src/attributes";
import {
  boundedText,
  TelemetryDurationMsMax,
  TelemetryTextMaxLength,
} from "./src/schema-primitives";

const IpcOperationSchema = z.enum(["list", "detail", "usage", "page_data"]);

export const IpcQuerySource = {
  Canonical: "canonical",
  Legacy: "legacy",
} as const;

export const IpcQueryExecution = {
  Count: "count",
  CursorPage: "cursor_page",
  DatabasePage: "database_page",
  DisplayValueFallback: "display_value_fallback",
  HydratedFallback: "hydrated_fallback",
  PreHydrationPage: "pre_hydration_page",
  Refused: "refused",
  Unsupported: "unsupported",
} as const;

export const IpcQueryRefusal = {
  UnsupportedVersion: "list_query_version_unsupported",
  UnsupportedField: "list_query_field_unsupported",
  UnsupportedOperator: "list_query_operator_unsupported",
  TooManyClauses: "list_query_too_many_clauses",
  TooManyValues: "list_query_too_many_values",
  TooManySortRules: "list_query_too_many_sort_rules",
  Malformed: "list_query_malformed",
} as const;
export type IpcQueryRefusal =
  (typeof IpcQueryRefusal)[keyof typeof IpcQueryRefusal];

export const IpcQuerySourceSchema = z.enum(IpcQuerySource);

export const IpcQueryExecutionSchema = z.enum(IpcQueryExecution);

export const IpcQueryRefusalSchema = z.enum(IpcQueryRefusal);

const IpcQueryPopulationCountSchema = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER);

export const IpcTelemetrySchema = z
  .object({
    [TelemetryAttribute.IpcOperation]: IpcOperationSchema,
    [TelemetryAttribute.DurationMs]: z
      .number()
      .int()
      .min(0)
      .max(TelemetryDurationMsMax),
    [TelemetryAttribute.IpcMatchedCount]:
      IpcQueryPopulationCountSchema.optional(),
    [TelemetryAttribute.IpcPayloadBytes]: z.number().int().min(0),
    [TelemetryAttribute.IpcResultCount]: z.number().int().min(0),
    [TelemetryAttribute.IpcQueryExecution]: IpcQueryExecutionSchema.optional(),
    [TelemetryAttribute.IpcQueryRefusal]: IpcQueryRefusalSchema.optional(),
    [TelemetryAttribute.IpcQuerySource]: IpcQuerySourceSchema.optional(),
    [TelemetryAttribute.IpcScannedCount]:
      IpcQueryPopulationCountSchema.optional(),
    [TelemetryAttribute.IpcSessionCount]: z.number().int().min(0).optional(),
    [TelemetryAttribute.ErrorType]: boundedText(
      TelemetryTextMaxLength.ErrorType
    ).optional(),
  })
  .strict();

export type IpcTelemetry = z.infer<typeof IpcTelemetrySchema>;

export const DeadEndRateRecordName = "dead_end.rate";

export const DeadEndRateRecordSchema = z.union([
  z.object({ [TelemetryAttribute.IpcOperation]: IpcOperationSchema }).strict(),
  z
    .object({
      [TelemetryAttribute.DeadEndPhase]: z.literal(DeadEndPhase.Rendered),
    })
    .strict(),
]);
