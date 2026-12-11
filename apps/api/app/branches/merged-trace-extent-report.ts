import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import {
  TraceExtentRejection,
  type UntrustworthyTraceExtent,
  untrustworthyTraceExtents,
} from "@repo/lib/branches/merged-trace";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";

export function warnOnUntrustworthyTraceExtents(
  items: readonly MergedTraceItem[],
  context: { organizationId: string }
): void {
  try {
    throttle.drainExpired(Date.now());
    const refused = untrustworthyTraceExtents(items);
    if (refused.length > 0) {
      reportRefusedExtents(refused, context.organizationId);
    }
  } catch (error) {
    log.warn("[merged-trace-extent] Failed to report a refused extent", {
      event: MERGED_TRACE_TOOL_EXTENT_INVALID_EVENT,
      organizationId: context.organizationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export function warnOnUnreadableTraceItems(
  unreadableCountBySession: ReadonlyMap<string, number>,
  context: { organizationId: string }
): void {
  try {
    unreadableThrottle.drainExpired(Date.now());
    if (unreadableCountBySession.size === 0) {
      return;
    }
    reportUnreadableItems(unreadableCountBySession, context.organizationId);
  } catch (error) {
    log.warn("[merged-trace-extent] Failed to report an unreadable item", {
      event: MERGED_TRACE_ITEM_UNREADABLE_EVENT,
      organizationId: context.organizationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export function resetMergedTraceExtentThrottle(): void {
  throttle.clear();
  unreadableThrottle.clear();
}

export const MERGED_TRACE_TOOL_EXTENT_INVALID_EVENT =
  "merged_trace_tool_extent_invalid";

const EXTENT_LOG_SAMPLE_SIZE = 10;

const KEY_DELIMITER = "|";
const REASON_DELIMITER = ",";

type ExtentDetectionScope = {
  organizationId: string;
  reasons: readonly TraceExtentRejection[];
};

function reportRefusedExtents(
  refused: readonly UntrustworthyTraceExtent[],
  organizationId: string
): void {
  const reasons = observedReasons(refused);
  const detectionScope: ExtentDetectionScope = { organizationId, reasons };
  const decision = throttle.record(
    `${organizationId}${KEY_DELIMITER}${reasons.join(REASON_DELIMITER)}`,
    detectionScope,
    Date.now()
  );
  if (decision.flushedSuppressedCount > 0) {
    emitAggregate(
      detectionScope,
      decision.flushedSuppressedCount,
      EmissionRollupCause.Window
    );
  }
  if (!decision.emit) {
    return;
  }
  log.warn(MERGED_TRACE_TOOL_EXTENT_INVALID_EVENT, {
    ...detectionScope,
    refusedCount: refused.length,
    countByReason: tallyByReason(refused),
    sample: refused
      .slice(0, EXTENT_LOG_SAMPLE_SIZE)
      .map(({ sessionId, reason, endMs }) => ({ sessionId, reason, endMs })),
    occurrences: 1,
  });
}

function emitAggregate(
  detectionScope: ExtentDetectionScope,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(MERGED_TRACE_TOOL_EXTENT_INVALID_EVENT, {
    ...detectionScope,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}

function observedReasons(
  refused: readonly UntrustworthyTraceExtent[]
): TraceExtentRejection[] {
  return [...new Set(refused.map((entry) => entry.reason))].sort();
}

function tallyByReason(
  refused: readonly UntrustworthyTraceExtent[]
): Partial<Record<TraceExtentRejection, number>> {
  const tally: Record<TraceExtentRejection, number> = {
    [TraceExtentRejection.NotFinite]: 0,
    [TraceExtentRejection.FractionalMs]: 0,
    [TraceExtentRejection.Negative]: 0,
    [TraceExtentRejection.BeyondRepresentableInstant]: 0,
    [TraceExtentRejection.BeforeStart]: 0,
  };
  for (const entry of refused) {
    tally[entry.reason] += 1;
  }
  const observed: Partial<Record<TraceExtentRejection, number>> = {};
  for (const [reason, count] of Object.entries(tally)) {
    if (count > 0) {
      observed[reason as TraceExtentRejection] = count;
    }
  }
  return observed;
}

const throttle = new FixedWindowEmissionThrottle<ExtentDetectionScope>({
  onFlush: (detectionScope, suppressedCount, cause) =>
    emitAggregate(detectionScope, suppressedCount, cause),
});

export const MERGED_TRACE_ITEM_UNREADABLE_EVENT =
  "merged_trace_item_unreadable";

const UNREADABLE_LOG_SAMPLE_SIZE = 10;

function reportUnreadableItems(
  unreadableCountBySession: ReadonlyMap<string, number>,
  organizationId: string
): void {
  const decision = unreadableThrottle.record(
    organizationId,
    { organizationId },
    Date.now()
  );
  if (decision.flushedSuppressedCount > 0) {
    emitUnreadableAggregate(
      organizationId,
      decision.flushedSuppressedCount,
      EmissionRollupCause.Window
    );
  }
  if (!decision.emit) {
    return;
  }
  const entries = [...unreadableCountBySession];
  log.warn(MERGED_TRACE_ITEM_UNREADABLE_EVENT, {
    organizationId,
    sessionCount: entries.length,
    totalUnreadableItemCount: entries.reduce(
      (sum, [, count]) => sum + count,
      0
    ),
    sample: entries
      .slice(0, UNREADABLE_LOG_SAMPLE_SIZE)
      .map(([sessionId, count]) => ({ sessionId, count })),
    occurrences: 1,
  });
}

function emitUnreadableAggregate(
  organizationId: string,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(MERGED_TRACE_ITEM_UNREADABLE_EVENT, {
    organizationId,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}

const unreadableThrottle = new FixedWindowEmissionThrottle<{
  organizationId: string;
}>({
  onFlush: (scope, suppressedCount, cause) =>
    emitUnreadableAggregate(scope.organizationId, suppressedCount, cause),
});
