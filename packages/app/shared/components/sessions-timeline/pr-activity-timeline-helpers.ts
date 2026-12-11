import {
  BranchTraceCompletenessState,
  type BranchTraceState,
} from "@repo/api/src/types/branch-trace";
import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";
import {
  formatCompact,
  formatCostPrecise,
} from "@repo/app/shared/lib/format-utils";
import type { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import type { ReactNode } from "react";
import type { PreferredLoc } from "../../lib/sessions-timeline/preferred-loc";
import type { TimelineActorColorDomain } from "../../lib/sessions-timeline/timeline-actor-domain";
import type {
  TimelineColumn,
  TimelineGrouping,
  TimelineSegment,
  TimelineSessionGroupBy,
} from "../../lib/sessions-timeline/timeline-model";
import { formatClock } from "../../lib/sessions-timeline/timeline-range";
import type { SessionCostSummaryBreakdown } from "../session-cost/session-cost-summary";
import {
  TIMELINE_UNAVAILABLE_VALUE,
  type TimelineTraceEvidence,
  TRACE_EVIDENCE_CLAIM,
} from "./pr-activity-timeline-evidence";

const MIN_BAR_PERCENT = 8;

export const TIMELINE_TOKEN_PARTS = [
  { key: "input", label: "Input", color: "var(--chart-2)" },
  { key: "output", label: "Output", color: "var(--chart-3)" },
  { key: "cache", label: "Cache read", color: "var(--muted-foreground)" },
] as const;

export type TimelineLegendEntry = {
  color: string;
  costUnavailable: boolean;
  inView: boolean;
  key: string;
  label: string;
  total: number;
};

export type PrActivityTimelineProps = {
  detail: SessionTimelineDetail;
  showBranchContext?: boolean;
  traceState?: BranchTraceState | null;
  isLoading?: boolean;
  actorDomain?: TimelineActorColorDomain;
  activeHourStart?: string | null;
  activeFraction?: number | null;
  grouping?: TimelineGrouping;
  sessionGroupBy?: TimelineSessionGroupBy;
  headerControls?: ReactNode;
  costSummary?: TimelineCostSummary;
  scale?: TimelineScale;
  windowStart?: number;
  onScrubHour?: (hourStart: string) => void;
  onGroupingChange?: (grouping: TimelineGrouping) => void;
  onPositionChange?: (column: number) => void;
  onScaleChange?: (scale: TimelineScale) => void;
  onWindowStartChange?: (windowStart: number) => void;
  positionColumn?: number | null;
  loc?: PreferredLoc;
  children?: ReactNode;
  className?: string;
};

export function resolveTimelineNoBarsMessage({
  columnCount,
  sourceSessionCount,
  sessionCount,
  traceCompleteness,
  showBranchContext = true,
}: {
  columnCount: number;
  sourceSessionCount?: number;
  sessionCount: number;
  traceCompleteness?: BranchTraceCompletenessState;
  showBranchContext?: boolean;
}): string | null {
  if (
    sessionCount === 0 &&
    (sourceSessionCount ?? 0) > 0 &&
    traceCompleteness === BranchTraceCompletenessState.Unavailable
  ) {
    return "Session timing is unavailable, so spend can't be charted by hour.";
  }
  const sessionLabel = `${sessionCount} session${sessionCount === 1 ? "" : "s"}`;
  if (columnCount === 0 && !showBranchContext) {
    return "Session timing is unavailable, so spend can't be charted by hour.";
  }
  if (columnCount === 0) {
    return `${sessionLabel} ran on this branch, but their timing has no measurable duration, so spend can't be charted by hour.`;
  }
  return null;
}

export function timelineBarHeightPercent(
  column: TimelineColumn,
  maxTotal: number
): number {
  if (column.isGap) {
    return 0;
  }
  if (column.total <= 0 || maxTotal <= 0) {
    return MIN_BAR_PERCENT;
  }
  return Math.max(
    MIN_BAR_PERCENT,
    Math.round((Math.sqrt(column.total) / Math.sqrt(maxTotal)) * 100)
  );
}

export function formatTimelineTokens(value: number): string {
  const rounded = Math.round(value);
  return rounded ? formatCompact(rounded) : "—";
}

export function formatTimelineBarLabel(column: TimelineColumn): string {
  const when = formatClock(Date.parse(column.hourStart));
  if (column.isGap) {
    return `${when} · idle`;
  }
  const breakdown = column.segments
    .map((segment) => {
      return `${segment.label} ${formatTimelineSegmentCost(segment)}`;
    })
    .join(" · ");
  return `${when} · ${formatCostPrecise(column.total)} · ${breakdown}`;
}

export function formatTimelineSegmentCost(
  segment: Pick<TimelineSegment, "costUnavailable" | "value">
): string {
  if (!segment.costUnavailable) {
    return formatCostPrecise(segment.value);
  }
  return segment.value > 0
    ? `${formatCostPrecise(segment.value)}*`
    : TIMELINE_UNAVAILABLE_VALUE;
}

export function buildTimelineLegend(
  columns: readonly TimelineColumn[],
  visibleColumns: readonly TimelineColumn[] = columns
): TimelineLegendEntry[] {
  const inViewKeys = new Set(
    visibleColumns.flatMap((column) =>
      column.segments.map((segment) => segment.key)
    )
  );
  const legendBySegment = new Map<string, TimelineLegendEntry>();
  for (const column of columns) {
    for (const segment of column.segments) {
      const entry = legendBySegment.get(segment.key) ?? {
        color: segment.color,
        costUnavailable: false,
        inView: inViewKeys.has(segment.key),
        key: segment.key,
        label: segment.label,
        total: 0,
      };
      entry.costUnavailable ||= segment.costUnavailable;
      entry.total += segment.value;
      legendBySegment.set(segment.key, entry);
    }
  }
  return [...legendBySegment.values()].sort((left, right) => {
    const byCost = right.total - left.total;
    if (byCost !== 0) {
      return byCost;
    }
    return left.label.localeCompare(right.label);
  });
}

export function hasLocPerDollarRatio(
  value: number | null,
  traceEvidence: TimelineTraceEvidence,
  evidenceMissing: boolean
): boolean {
  return (
    value != null &&
    Number.isFinite(value) &&
    !evidenceMissing &&
    !TRACE_EVIDENCE_CLAIM[traceEvidence].unavailable
  );
}

export type TimelineCostSummary = {
  attributed: boolean;
  breakdown?: SessionCostSummaryBreakdown;
};
