import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import type { UpsertSessionsContext } from "./records";
import { boundSampledIdentifier } from "./sampled-identifier";
import { SessionSyncMetric } from "./session-sync-metrics";

export const MAX_DROPPED_USAGE_KEYS_PER_SYNC_REQUEST = 20;

export function foldDroppedUsageBuckets(
  tally: { count: number; keys: Set<string> },
  componentKeys: readonly string[] | undefined
): void {
  for (const componentKey of componentKeys ?? []) {
    tally.count += 1;
    if (tally.keys.size < MAX_DROPPED_USAGE_KEYS_PER_SYNC_REQUEST) {
      tally.keys.add(boundSampledIdentifier(componentKey));
    }
  }
}

export type UnstorableCounterTally = {
  count: number;
  fields: Set<string>;
  sessionIds: string[];
};

export function foldUnstorableCounters(
  tally: UnstorableCounterTally,
  fields: readonly string[] | undefined,
  externalSessionId: string
): void {
  if (!fields || fields.length === 0) {
    return;
  }
  for (const field of fields) {
    tally.count += 1;
    tally.fields.add(field);
  }
  if (tally.sessionIds.length < MAX_DROPPED_USAGE_KEYS_PER_SYNC_REQUEST) {
    tally.sessionIds.push(boundSampledIdentifier(externalSessionId));
  }
}

export function reportUnstorableCounters(
  context: UpsertSessionsContext,
  tally: UnstorableCounterTally
): void {
  if (tally.count === 0) {
    return;
  }
  log.warn("Dropped session counters that int4 columns cannot hold", {
    computeTargetId: context.computeTargetId,
    droppedCount: tally.count,
    fields: [...tally.fields],
    organizationId: context.organizationId,
    sessionIds: tally.sessionIds,
  });
  emitTelemetryMetric({
    metric: SessionSyncMetric.UnstorableCounterDropped,
    organizationId: context.organizationId,
    computeTargetId: context.computeTargetId,
    count: tally.count,
  });
}

export function reportDroppedUsageBuckets(
  context: UpsertSessionsContext,
  tally: { count: number; keys: Set<string> }
): void {
  if (tally.count === 0) {
    return;
  }
  log.warn("Dropped component usage buckets that overflowed int4", {
    componentKeys: [...tally.keys],
    computeTargetId: context.computeTargetId,
    droppedCount: tally.count,
    organizationId: context.organizationId,
  });
  emitTelemetryMetric({
    metric: SessionSyncMetric.UsageCountOverflowDropped,
    organizationId: context.organizationId,
    computeTargetId: context.computeTargetId,
    count: tally.count,
  });
}
