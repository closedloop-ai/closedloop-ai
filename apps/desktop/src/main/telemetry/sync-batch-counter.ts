import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import {
  SyncBatchCounterName,
  SyncBatchCounterSchema,
  type SyncLane,
  type SyncOutcome,
} from "@closedloop-ai/telemetry-contract/sync";
import { metrics } from "@opentelemetry/api";

export const SYNC_METER_NAME = "closedloop-desktop-sync";

export function recordSyncBatchOutcome(input: {
  outcome: SyncOutcome;
  lane?: SyncLane;
}): void {
  try {
    const attributes = SyncBatchCounterSchema.parse({
      [TelemetryAttribute.SyncOutcome]: input.outcome,
      ...(input.lane ? { [TelemetryAttribute.SyncLane]: input.lane } : {}),
    });
    metrics
      .getMeter(SYNC_METER_NAME)
      .createCounter(SyncBatchCounterName, {
        description:
          "Sync batches by outcome and lane, counted on the metrics pipeline so the rate is not tail-sampled.",
      })
      .add(1, attributes);
  } catch {}
}
