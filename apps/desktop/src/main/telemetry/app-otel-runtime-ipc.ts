import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import {
  IpcQueryExecutionSchema,
  type IpcQueryRefusal,
  IpcQueryRefusalSchema,
  IpcQuerySourceSchema,
  IpcTelemetrySchema,
} from "@closedloop-ai/telemetry-contract/ipc";
import type { Attributes } from "@opentelemetry/api";
import type {
  ListQueryExecution,
  ListQuerySource,
} from "@repo/api/src/types/list-query-observability";

export const DesktopIpcOperation = {
  List: "list",
  Detail: "detail",
  Usage: "usage",
  PageData: "page_data",
} as const;

export type DesktopIpcOperation =
  (typeof DesktopIpcOperation)[keyof typeof DesktopIpcOperation];

export type DesktopIpcPerfEventInput = {
  operation: DesktopIpcOperation;
  startTimeUnixMs: number;
  durationMs: number;
  payloadBytes: number;
  resultCount: number;
  matchedCount?: number;
  scannedCount?: number;
  sessionCount?: number;
  errorType?: string;
  source?: ListQuerySource;
  execution?: ListQueryExecution;
  refusal?: IpcQueryRefusal;
};

export function buildDesktopIpcPerfAttributes(
  input: DesktopIpcPerfEventInput
): Attributes {
  const querySource = IpcQuerySourceSchema.safeParse(input.source);
  const queryExecution = IpcQueryExecutionSchema.safeParse(input.execution);
  const queryRefusal = IpcQueryRefusalSchema.safeParse(input.refusal);

  return IpcTelemetrySchema.parse({
    [TelemetryAttribute.IpcOperation]: input.operation,
    [TelemetryAttribute.DurationMs]: input.durationMs,
    ...(input.matchedCount === undefined
      ? {}
      : { [TelemetryAttribute.IpcMatchedCount]: input.matchedCount }),
    [TelemetryAttribute.IpcPayloadBytes]: input.payloadBytes,
    ...(queryExecution.success
      ? { [TelemetryAttribute.IpcQueryExecution]: queryExecution.data }
      : {}),
    ...(queryRefusal.success
      ? { [TelemetryAttribute.IpcQueryRefusal]: queryRefusal.data }
      : {}),
    ...(querySource.success
      ? { [TelemetryAttribute.IpcQuerySource]: querySource.data }
      : {}),
    [TelemetryAttribute.IpcResultCount]: input.resultCount,
    ...(input.scannedCount === undefined
      ? {}
      : { [TelemetryAttribute.IpcScannedCount]: input.scannedCount }),
    ...(input.sessionCount === undefined
      ? {}
      : { [TelemetryAttribute.IpcSessionCount]: input.sessionCount }),
    ...(input.errorType
      ? { [TelemetryAttribute.ErrorType]: input.errorType }
      : {}),
  });
}
