import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { ActivityTilingSkipReason } from "./activity-segment-persistence";
import type { UpsertSessionsContext } from "./records";
import type { UpsertSessionSliceResult } from "./session-slice-result";
import {
  DefinitionWriteHashDropReason,
  SessionSyncMetric,
} from "./session-sync-metrics";

const UNMODELLED_STATUS_SAMPLE_LIMIT = 5;
const UNMODELLED_STATUS_SAMPLE_MAX_CHARS = 64;

export type StatusFoldTally = {
  record(outcome: UpsertSessionSliceResult): void;
  emit(context: UpsertSessionsContext): void;
};

export function createStatusFoldTally(): StatusFoldTally {
  let unmodelledCount = 0;
  let contradictorySessionEndCount = 0;
  let implausibleCreatedAtCount = 0;
  let implausibleDefinitionWriteTimeCount = 0;
  let malformedDefinitionWriteHashCount = 0;
  let overCapDefinitionWriteHashCount = 0;
  const activityTilingRefusals = emptyActivityTilingRefusalCounts();
  const unmodelledSamples = new Set<string>();

  return {
    record(outcome) {
      const refusalReason = outcome.activityTilingSkipReason;
      if (
        refusalReason &&
        Object.hasOwn(activityTilingRefusals, refusalReason)
      ) {
        activityTilingRefusals[refusalReason]++;
      }
      if (outcome.droppedContradictorySessionEnd) {
        contradictorySessionEndCount++;
      }
      if (outcome.droppedImplausibleCreatedAt) {
        implausibleCreatedAtCount++;
      }
      implausibleDefinitionWriteTimeCount +=
        outcome.droppedImplausibleDefinitionWriteTimes ?? 0;
      malformedDefinitionWriteHashCount +=
        outcome.droppedMalformedDefinitionWriteHashes ?? 0;
      overCapDefinitionWriteHashCount +=
        outcome.droppedOverCapDefinitionWriteHashes ?? 0;
      if (outcome.unmodelledStatus) {
        unmodelledCount++;
        if (unmodelledSamples.size < UNMODELLED_STATUS_SAMPLE_LIMIT) {
          unmodelledSamples.add(
            outcome.unmodelledStatus.slice(
              0,
              UNMODELLED_STATUS_SAMPLE_MAX_CHARS
            )
          );
        }
      }
    },
    emit(context) {
      emitFoldCount(context, {
        metric: SessionSyncMetric.UnmodelledStatusFolded,
        count: unmodelledCount,
        unmodelledStatusSamples: [...unmodelledSamples],
      });
      for (const [reason, count] of Object.entries(activityTilingRefusals)) {
        emitFoldCount(context, {
          metric: SessionSyncMetric.ActivityTilingSliceRefused,
          count,
          reason,
        });
      }
      emitFoldCount(context, {
        metric: SessionSyncMetric.ContradictorySessionEndDropped,
        count: contradictorySessionEndCount,
      });
      emitFoldCount(context, {
        metric: SessionSyncMetric.ImplausibleCreatedAtDropped,
        count: implausibleCreatedAtCount,
      });
      emitFoldCount(context, {
        metric: SessionSyncMetric.ImplausibleDefinitionWriteTimeDropped,
        count: implausibleDefinitionWriteTimeCount,
      });
      emitFoldCount(context, {
        metric: SessionSyncMetric.DefinitionWriteHashDropped,
        count: malformedDefinitionWriteHashCount,
        reason: DefinitionWriteHashDropReason.Malformed,
      });
      emitFoldCount(context, {
        metric: SessionSyncMetric.DefinitionWriteHashDropped,
        count: overCapDefinitionWriteHashCount,
        reason: DefinitionWriteHashDropReason.OverCap,
      });
    },
  };
}

function emitFoldCount(
  context: UpsertSessionsContext,
  emission: {
    metric: SessionSyncMetric;
    count: number;
    reason?: string;
    unmodelledStatusSamples?: readonly string[];
  }
): void {
  if (emission.count <= 0) {
    return;
  }
  try {
    emitTelemetryMetric({
      metric: emission.metric,
      organizationId: context.organizationId,
      computeTargetId: context.computeTargetId,
      count: emission.count,
      ...(emission.reason ? { reason: emission.reason } : {}),
      ...(emission.unmodelledStatusSamples?.length
        ? { unmodelledStatusSamples: emission.unmodelledStatusSamples }
        : {}),
    });
  } catch (error) {
    log.warn("[agent-sessions] Failed to emit status fold", {
      metric: emission.metric,
      count: emission.count,
      error: parseError(error),
    });
  }
}

function emptyActivityTilingRefusalCounts(): Record<
  ActivityTilingSkipReason,
  number
> {
  const seeded: Record<ActivityTilingSkipReason, number> = {
    [ActivityTilingSkipReason.VersionMismatch]: 0,
  };
  return Object.assign(Object.create(null), seeded);
}
