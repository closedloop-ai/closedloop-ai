import type { BranchSession } from "@repo/api/src/types/branch";
import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";
import {
  TIMELINE_VISIBLE_COLUMNS,
  TimelineScale,
  type TimelineScale as TimelineScaleType,
  timelineColumnStartMs,
} from "@repo/app/shared/lib/timeline-column-clock";
import {
  clampTimelineWindowStart,
  resolveTimelineScaleGeometry,
  type TimelineScaleGeometry,
} from "@repo/app/shared/lib/timeline-scale";
import type { TimelineActorColorDomain } from "./timeline-actor-domain";
import {
  type ActiveSpan,
  accumulateSession,
  isSessionCostUnavailable,
  resolveActiveSpans,
  resolveOwner,
  toTimelineSessionIdentity,
} from "./timeline-contributions";
import {
  type ColumnTimelineBucket,
  DEFAULT_TIMELINE_GROUPING,
  MAX_TIMELINE_SPAN_MS,
  type SessionTimeline,
  type TimelineBucket,
  type TimelineBuildOptions,
  type TimelineColumn,
  type TimelineGrouping,
  type TimelineSessionIdentity,
} from "./timeline-model";
import {
  distinctTimelineSessions,
  resolveTimelineSessionCost,
  resolveTimelineSessionFallbackCostScale,
} from "./timeline-session-cost";

type ResolvedTimelineWindow = {
  columns: TimelineColumn[];
  endMs: number | null;
  maxTotal: number;
  maxWindowStart: number;
  startMs: number | null;
  totalColumns: number;
  windowStart: number;
};

function toColumn(
  hourStart: string,
  buckets: Map<string, TimelineBucket> | undefined
): TimelineColumn {
  if (!buckets || buckets.size === 0) {
    return {
      hourStart,
      total: 0,
      segments: [],
      isGap: true,
      hasConcurrency: false,
    };
  }
  const segments = [...buckets.entries()]
    .map(([key, bucket]) => ({
      key,
      label: bucket.label,
      owner: bucket.owner,
      value: bucket.cost,
      input: bucket.input,
      output: bucket.output,
      cache: bucket.cache,
      color: bucket.color,
      costUnavailable: bucket.costUnavailable,
      hasKnownCost: bucket.hasKnownCost,
      sortRank: bucket.sortRank,
    }))
    .sort((a, b) => {
      const byRank = a.sortRank - b.sortRank;
      if (byRank !== 0) {
        return byRank;
      }
      const byCost = b.value - a.value;
      if (byCost !== 0) {
        return byCost;
      }
      return a.label.localeCompare(b.label);
    })
    .map(({ sortRank: _sortRank, ...segment }) => segment);
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  return {
    hourStart,
    total,
    segments,
    isGap: false,
    hasConcurrency: segments.length >= 2,
  };
}

export function buildSessionTimeline(
  detail: SessionTimelineDetail,
  domain: TimelineActorColorDomain,
  grouping: TimelineGrouping = DEFAULT_TIMELINE_GROUPING,
  options: TimelineBuildOptions = {}
): SessionTimeline {
  const scale = options.scale ?? TimelineScale.OneHour;
  const itemsBySession = new Map<string, MergedTraceItem[]>();
  for (const item of detail.mergedTrace) {
    const list = itemsBySession.get(item.sessionId) ?? [];
    list.push(item);
    itemsBySession.set(item.sessionId, list);
  }

  const sessions = distinctTimelineSessions(detail.sessions);
  const distinctSessionCount = sessions.length;

  const fallbackScale = resolveTimelineSessionFallbackCostScale(
    detail,
    sessions
  );
  const branchCostUnavailable = detail.attributedCostUsd === null;

  const bucketable: Array<{ session: BranchSession; spans: ActiveSpan[] }> = [];
  const nonBucketableSessions: TimelineSessionIdentity[] = [];
  let extentStartMs = Number.POSITIVE_INFINITY;
  let extentEndMs = Number.NEGATIVE_INFINITY;
  for (const session of sessions) {
    const spans = resolveActiveSpans(
      session,
      itemsBySession.get(session.sessionId) ?? []
    );
    if (spans.length === 0) {
      nonBucketableSessions.push(toTimelineSessionIdentity(session));
      continue;
    }
    bucketable.push({ session, spans });
    for (const span of spans) {
      extentStartMs = Math.min(extentStartMs, span.start);
      extentEndMs = Math.max(extentEndMs, span.end);
    }
  }

  if (bucketable.length === 0) {
    return emptySessionTimeline({
      columnMs: resolveTimelineScaleGeometry({ endMs: 0, scale, startMs: 0 })
        .columnMs,
      distinctSessionCount,
      nonBucketableSessions,
    });
  }

  const geometry = resolveTimelineScaleGeometry({
    endMs: extentEndMs,
    scale,
    startMs: extentStartMs,
  });
  const totalColumns = Math.min(
    geometry.totalColumns,
    maxCanonicalColumns(geometry.originMs, scale)
  );

  const acc: ColumnTimelineBucket = new Map();
  const bucketableSessionSpans = bucketable.map(({ session, spans }) => ({
    identity: toTimelineSessionIdentity(session),
    ...accumulateSession({
      acc,
      cost: resolveTimelineSessionCost(
        session,
        fallbackScale,
        branchCostUnavailable
      ),
      costUnavailable: isSessionCostUnavailable(session, branchCostUnavailable),
      domain,
      geometry,
      grouping,
      owner: resolveOwner(session),
      scale,
      sessionGroupBy: options.sessionGroupBy,
      session,
      spans,
      totalColumns,
    }),
  }));

  const allColumns = Array.from({ length: totalColumns }, (_, column) =>
    toColumn(
      new Date(
        timelineColumnStartMs({
          columnIndex: column,
          originMs: geometry.originMs,
          scale,
        })
      ).toISOString(),
      acc.get(column)
    )
  );
  const renderedSegments = allColumns.flatMap((column) => column.segments);
  const hasChartableCost =
    !branchCostUnavailable &&
    renderedSegments.some((segment) => segment.hasKnownCost);
  const chartableCostUsd = renderedSegments.reduce(
    (total, segment) => total + segment.value,
    0
  );
  const truncatedSessions = bucketableSessionSpans.flatMap((session) =>
    session.truncated || session.maxColumn > totalColumns - 1
      ? [session.identity]
      : []
  );
  const visibleWindow = resolveTimelineWindow({
    allColumns,
    geometry,
    scale,
    totalColumns,
    windowStart: options.windowStart ?? 0,
  });

  return {
    columns: visibleWindow.columns,
    allColumns,
    maxTotal: visibleWindow.maxTotal,
    startMs: visibleWindow.startMs,
    endMs: visibleWindow.endMs,
    fullStartMs: geometry.originMs,
    fullEndMs: timelineColumnStartMs({
      columnIndex: totalColumns,
      originMs: geometry.originMs,
      scale,
    }),
    columnMs: geometry.columnMs,
    windowStart: visibleWindow.windowStart,
    maxWindowStart: visibleWindow.maxWindowStart,
    totalColumns: visibleWindow.totalColumns,
    chartableCostUsd: hasChartableCost ? chartableCostUsd : null,
    peakColumnCostUsd: hasChartableCost
      ? resolvePeakColumnTotal(allColumns)
      : null,
    nonBucketableSessions,
    truncatedSessions,
    distinctSessionCount,
  };
}

function emptySessionTimeline({
  columnMs,
  distinctSessionCount,
  nonBucketableSessions,
}: {
  columnMs: number;
  distinctSessionCount: number;
  nonBucketableSessions: TimelineSessionIdentity[];
}): SessionTimeline {
  return {
    columns: [],
    allColumns: [],
    maxTotal: 0,
    startMs: null,
    endMs: null,
    fullStartMs: null,
    fullEndMs: null,
    columnMs,
    windowStart: 0,
    maxWindowStart: 0,
    totalColumns: 0,
    chartableCostUsd: null,
    peakColumnCostUsd: null,
    nonBucketableSessions,
    truncatedSessions: [],
    distinctSessionCount,
  };
}

function resolveTimelineWindow({
  allColumns,
  geometry,
  scale,
  totalColumns,
  windowStart,
}: {
  allColumns: readonly TimelineColumn[];
  geometry: TimelineScaleGeometry;
  scale: TimelineScaleType;
  totalColumns: number;
  windowStart: number;
}): ResolvedTimelineWindow {
  const maxWindowStart = Math.max(0, totalColumns - TIMELINE_VISIBLE_COLUMNS);
  const start = clampTimelineWindowStart(windowStart, maxWindowStart);
  const columns = allColumns.slice(start, start + TIMELINE_VISIBLE_COLUMNS);
  const columnStartMs = (columnIndex: number) =>
    timelineColumnStartMs({ columnIndex, originMs: geometry.originMs, scale });
  return {
    columns: [...columns],
    endMs: columns.length === 0 ? null : columnStartMs(start + columns.length),
    maxTotal: columns.reduce(
      (total, column) => Math.max(total, column.total),
      0
    ),
    maxWindowStart,
    startMs: columns.length === 0 ? null : columnStartMs(start),
    totalColumns,
    windowStart: start,
  };
}

function maxCanonicalColumns(
  originMs: number,
  scale: TimelineScaleType
): number {
  return resolveTimelineScaleGeometry({
    endMs: originMs + MAX_TIMELINE_SPAN_MS,
    scale,
    startMs: originMs,
  }).totalColumns;
}

function resolvePeakColumnTotal(
  columns: readonly TimelineColumn[]
): number | null {
  let peak = 0;
  for (const column of columns) {
    if (!Number.isFinite(column.total) || column.total < 0) {
      return null;
    }
    peak = Math.max(peak, column.total);
  }
  return peak;
}
