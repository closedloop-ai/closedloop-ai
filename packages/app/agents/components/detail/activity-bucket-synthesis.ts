import type {
  ActivityBucket,
  AgentSessionDetail,
  SyncedAgentSessionTokenUsage,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { formatMarkerTime } from "@repo/app/agents/lib/session-marker-time";
import { UNKNOWN_MODEL_LABEL } from "@repo/app/agents/lib/session-timeline-stacks";
import type { ActivityMarker } from "@repo/app/shared/components/session-trace/timeline-axis";
import { formatTime } from "@repo/app/shared/lib/date-utils";
import {
  alignBucketRowsToTranscript,
  getBucketIndexFromMs,
} from "@repo/app/shared/lib/session-trace/timeline-geometry";
import {
  getTimedRowBounds,
  getTurnItemMs,
  hasTimedTraceRow,
  hasTraceRow,
  type SessionTimelineWindow,
} from "@repo/app/shared/lib/session-trace/timeline-window-bounds";

export type ActivityBucketStrip = {
  buckets: ActivityBucket[];
  synthesized: boolean;
};

export function buildActivityBuckets(
  session: AgentSessionDetail,
  markers: ActivityMarker[],
  window: SessionTimelineWindow | null
): ActivityBucketStrip {
  if (session.activityBuckets && session.activityBuckets.length > 0) {
    return {
      buckets: alignBucketRowsToTranscript(
        session.activityBuckets,
        session,
        window
      ),
      synthesized: false,
    };
  }

  const rows = session.turnItems ?? [];
  if (rows.length === 0) {
    return { buckets: [], synthesized: false };
  }

  const timedRows = rows.filter(hasTimedTraceRow);
  if (timedRows.length === 0) {
    return {
      buckets: buildEvenActivityBuckets(session, rows, markers),
      synthesized: true,
    };
  }

  return {
    buckets: buildTimedActivityBuckets(session, timedRows, window),
    synthesized: true,
  };
}

function buildTimedActivityBuckets(
  session: AgentSessionDetail,
  timedRows: readonly (TurnItem & { _row: number; t: string })[],
  window: SessionTimelineWindow | null
): ActivityBucket[] {
  const rowBounds = getTimedRowBounds(timedRows);
  const firstMs = window ? window.startMs : rowBounds.minMs;
  const lastMs = window ? window.endMs : rowBounds.maxMs;
  const spanMs = Math.max(1, lastMs - firstMs);
  const bucketCount = getFallbackBucketCount(spanMs, timedRows.length);
  const model = resolveSynthesizedBucketModel(session);
  const buckets = Array.from(
    { length: bucketCount },
    (_, bucketIndex): ActivityBucket => ({
      key: `time-${bucketIndex}-${Math.round(firstMs + (spanMs * bucketIndex) / bucketCount)}`,
      label: formatBucketLabel(firstMs + (spanMs * bucketIndex) / bucketCount),
      cIn: 0,
      cOut: 0,
      cCache: 0,
      total: 0,
      toolStart: 0,
      tl0: null,
      byModel: {
        [model]: {
          cIn: 0,
          cOut: 0,
          cCache: 0,
        },
      },
      binStartMs: firstMs + (spanMs * bucketIndex) / bucketCount,
      binEndMs: firstMs + (spanMs * (bucketIndex + 1)) / bucketCount,
    })
  );

  for (const row of timedRows) {
    const bucket =
      buckets[
        getBucketIndexFromMs(getTurnItemMs(row), firstMs, spanMs, bucketCount)
      ];
    bucket.total += getTurnEventCount(row);
    bucket.toolStart += getTurnToolCallCount(row);
    if (bucket.tl0 == null || row._row < bucket.tl0) {
      bucket.tl0 = row._row;
    }
  }

  const totalWeight = buckets.reduce(
    (sum, bucket) => sum + getFallbackBucketWeight(bucket),
    0
  );
  const totalCost = Math.max(
    session.estimatedCost ?? MIN_ACTIVITY_COST,
    MIN_ACTIVITY_COST
  );
  for (const bucket of buckets) {
    const weight = getFallbackBucketWeight(bucket);
    if (weight === 0 || totalWeight === 0) {
      continue;
    }
    const bucketCost = totalCost * (weight / totalWeight);
    applyBucketCost(bucket, model, bucketCost);
  }

  return buckets;
}

function buildEvenActivityBuckets(
  session: AgentSessionDetail,
  rows: TurnItem[],
  markers: ActivityMarker[]
): ActivityBucket[] {
  const bucketCount = Math.min(16, Math.max(4, rows.length));
  const bucketSize = Math.ceil(rows.length / bucketCount);
  const cost = Math.max(
    session.estimatedCost ?? MIN_ACTIVITY_COST,
    MIN_ACTIVITY_COST
  );
  const costPerRow = cost / rows.length;
  const model = resolveSynthesizedBucketModel(session);
  return Array.from({ length: bucketCount }, (_, bucketIndex) => {
    const firstIndex = bucketIndex * bucketSize;
    const bucketRows = rows.slice(firstIndex, firstIndex + bucketSize);
    const firstRow = bucketRows.find(hasTraceRow);
    const toolStart = sumOver(bucketRows, getTurnToolCallCount);
    const bucketCost = bucketRows.length * costPerRow;
    const idle = bucketRows.length === 0;
    const bucket: ActivityBucket = {
      key: `even-${bucketIndex}-${firstIndex}`,
      label: firstRow ? formatMarkerTime(firstRow.t) : "",
      cIn: 0,
      cOut: 0,
      cCache: 0,
      total: sumOver(bucketRows, getTurnEventCount),
      toolStart,
      tl0: firstRow?._row ?? markers[bucketIndex]?.tl ?? null,
      byModel: {
        [model]: {
          cIn: 0,
          cOut: 0,
          cCache: 0,
        },
      },
    };
    if (!idle) {
      applyBucketCost(bucket, model, bucketCost);
    }
    return bucket;
  });
}

function getTurnEventCount(row: TurnItem): number {
  return row.type === "tools" ? Math.max(1, row.items.length) : 1;
}

function getTurnToolCallCount(row: TurnItem): number {
  return row.type === "tools" ? Math.max(1, row.items.length) : 0;
}

function sumOver(
  rows: readonly TurnItem[],
  count: (row: TurnItem) => number
): number {
  return rows.reduce((sum, row) => sum + count(row), 0);
}

function getFallbackBucketCount(spanMs: number, rowCount: number): number {
  if (spanMs >= DAY_MS) {
    return 48;
  }
  if (spanMs >= FOUR_HOURS_MS) {
    return 32;
  }
  return Math.min(16, Math.max(4, rowCount));
}

function formatBucketLabel(value: number): string {
  return formatTime(new Date(value));
}

function getFallbackBucketWeight(bucket: ActivityBucket): number {
  if (bucket.total === 0) {
    return 0;
  }
  return bucket.total + bucket.toolStart * 3;
}

function applyBucketCost(
  bucket: ActivityBucket,
  model: string,
  bucketCost: number
) {
  bucket.cIn = bucketCost * ACTIVITY_COST_INPUT_RATIO;
  bucket.cOut = bucketCost * ACTIVITY_COST_OUTPUT_RATIO;
  bucket.cCache = bucketCost * ACTIVITY_COST_CACHE_RATIO;
  bucket.byModel[model] = {
    cIn: bucket.cIn,
    cOut: bucket.cOut,
    cCache: bucket.cCache,
  };
}

function resolveSynthesizedBucketModel(session: AgentSessionDetail): string {
  const billedUsage = (session.tokenUsageByModel ?? []).filter(hasBilledUsage);
  const billedModels = new Set(
    billedUsage
      .map((usage) => namedModel(usage.model))
      .filter((model): model is string => model !== null)
  );
  const hasUnnamedBilledUsage = billedUsage.some(
    (usage) => namedModel(usage.model) === null
  );
  if (hasUnnamedBilledUsage || billedModels.size > 1) {
    return UNKNOWN_MODEL_LABEL;
  }
  const [onlyBilledModel] = billedModels;
  return (
    onlyBilledModel ??
    namedModel(session.primaryModel) ??
    namedModel(session.model) ??
    UNKNOWN_MODEL_LABEL
  );
}

function namedModel(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

function hasBilledUsage(usage: SyncedAgentSessionTokenUsage): boolean {
  const tokens =
    usage.inputTokens +
    usage.outputTokens +
    usage.cacheReadTokens +
    usage.cacheWriteTokens;
  return tokens > 0 || (usage.estimatedCostUsd ?? 0) > 0;
}

const DAY_MS = 86_400_000;
const FOUR_HOURS_MS = 14_400_000;
const MIN_ACTIVITY_COST = 0.01;
const ACTIVITY_COST_INPUT_RATIO = 0.08;
const ACTIVITY_COST_OUTPUT_RATIO = 0.23;
const ACTIVITY_COST_CACHE_RATIO = 0.69;
