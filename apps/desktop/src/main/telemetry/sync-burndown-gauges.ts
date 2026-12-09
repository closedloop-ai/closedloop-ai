import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import {
  SyncBurndownGaugeName,
  SyncBurndownGaugeSchema,
} from "@closedloop-ai/telemetry-contract/sync";
import { metrics } from "@opentelemetry/api";
import {
  isLaneMeasured,
  laneMeasuredAnEmptyQueue,
  laneMeasuresOldestPendingAge,
  type SyncBurndownSnapshot,
  type SyncLaneBurndown,
} from "../../shared/sync-burndown-contract.js";
import { SYNC_METER_NAME } from "./sync-batch-counter.js";

const GAUGE_META: Record<
  SyncBurndownGaugeName,
  { description: string; unit: string }
> = {
  [SyncBurndownGaugeName.ItemsRemaining]: {
    description:
      "Items a desktop sync lane still owes the cloud, counted with the lane's own pending predicate. A measured 0 means drained; a capped probe reports a FLOOR, so read '>= N', never '= N'.",
    unit: "{item}",
  },
  [SyncBurndownGaugeName.OldestPendingAgeMs]: {
    description:
      "Age of the oldest item a desktop sync lane still owes, on the DEVICE's own clock. Not comparable with the server-stamped session.ingestion.* pair.",
    unit: "ms",
  },
  [SyncBurndownGaugeName.DeadLettered]: {
    description:
      "Items a desktop sync lane is holding in an abandoned state at this sample. Not a cumulative loss tally — it decreases when a lane re-pends.",
    unit: "{item}",
  },
};

export function recordSyncBurndownSample(snapshot: SyncBurndownSnapshot): void {
  for (const lane of snapshot.lanes) {
    recordLaneBurndown(lane);
  }
}

function recordLaneBurndown(lane: SyncLaneBurndown): void {
  try {
    if (!isLaneMeasured(lane)) {
      return;
    }
    const attributes = SyncBurndownGaugeSchema.parse({
      [TelemetryAttribute.SyncLane]: lane.lane,
    });

    if (lane.itemsRemaining !== null) {
      recordGauge(
        SyncBurndownGaugeName.ItemsRemaining,
        lane.itemsRemaining,
        attributes
      );
    }

    const oldestPendingAgeMs = measuredOldestPendingAgeMs(lane);
    if (oldestPendingAgeMs !== null) {
      recordGauge(
        SyncBurndownGaugeName.OldestPendingAgeMs,
        oldestPendingAgeMs,
        attributes
      );
    }

    recordGauge(
      SyncBurndownGaugeName.DeadLettered,
      lane.deadLetteredCount,
      attributes
    );
  } catch {}
}

function measuredOldestPendingAgeMs(lane: SyncLaneBurndown): number | null {
  if (!laneMeasuresOldestPendingAge(lane)) {
    return null;
  }
  if (lane.oldestPendingAgeMs !== null) {
    return lane.oldestPendingAgeMs;
  }
  return laneMeasuredAnEmptyQueue(lane) ? 0 : null;
}

function recordGauge(
  name: SyncBurndownGaugeName,
  value: number,
  attributes: Record<string, string>
): void {
  const meta = GAUGE_META[name];
  metrics
    .getMeter(SYNC_METER_NAME)
    .createGauge(name, {
      description: meta.description,
      unit: meta.unit,
    })
    .record(value, attributes);
}
