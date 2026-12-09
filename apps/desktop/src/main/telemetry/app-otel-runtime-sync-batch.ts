import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import type { DesktopSyncBatchEventInput } from "./app-otel-runtime.js";

export function buildSyncBatchAttributes(
  input: DesktopSyncBatchEventInput
): Record<string, unknown> {
  const attributes: Record<string, unknown> = {
    [TelemetryAttribute.SyncEvent]: "batch",
    [TelemetryAttribute.SyncOutcome]: input.outcome,
  };
  const optional: [string, unknown][] = [
    [TelemetryAttribute.SyncPayloadBytes, input.payloadBytes],
    [TelemetryAttribute.SyncLatencyMs, input.latencyMs],
    [TelemetryAttribute.SyncReason, input.reason],
    [TelemetryAttribute.SyncLane, input.lane],
    [TelemetryAttribute.SyncDeadLetteredCount, input.deadLetteredCount],
    [TelemetryAttribute.SyncBatchId, input.batchId],
    [TelemetryAttribute.SyncSessionCount, input.sessionCount],
    [TelemetryAttribute.SyncAttempt, input.attempt],
    [TelemetryAttribute.SyncPayloadShaping, input.payloadShaping],
    [
      TelemetryAttribute.SyncTilingStrippedCount,
      input.tilingStrippedSessionCount,
    ],
    [TelemetryAttribute.SyncFreshestSessionLagMs, input.freshestSessionLagMs],
  ];
  for (const [key, value] of optional) {
    if (value !== undefined) {
      attributes[key] = value;
    }
  }
  return attributes;
}
