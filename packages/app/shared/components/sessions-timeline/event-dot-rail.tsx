"use client";

import type { BranchCommit } from "@repo/api/src/types/branch";
import type { BranchAssociatedPullRequest } from "@repo/api/src/types/branch-associated-pull-request";
import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import { TimelineMarkerRail } from "@repo/app/shared/components/timeline-marker-rail";
import type { TimelineScale as TimelineScaleType } from "@repo/app/shared/lib/timeline-column-clock";
import type { TimelineMarkerInput } from "@repo/app/shared/lib/timeline-marker-packing";
import { cn } from "@repo/design-system/lib/utils";
import { memo, useMemo } from "react";
import {
  type TimeRange,
  timeRange,
} from "../../lib/sessions-timeline/timeline-range";
import {
  columnAlignedRangeForDots,
  deriveTimelineLifecycleDots,
  deriveTraceEventDots,
  getEventDotKey,
  getEventDotStableOrderKey,
  isDotInActiveColumn,
  markerLeftPct,
} from "./event-dot-rail-dots";
import {
  COLOR_SEMANTIC,
  EventCluster,
  EventDot,
  TIMELINE_EVENT_MARKER_GEOMETRY,
  type TimelineEventMarkerPayload,
} from "./event-dot-rail-glyphs";

export type TimelineEventDotRailProps = {
  traceItems: readonly MergedTraceItem[];
  mergedAt?: string | null;
  openedAt?: string | null;
  commits?: readonly BranchCommit[];
  prNumber?: number | null;
  pullRequests?: readonly BranchAssociatedPullRequest[];
  /** @deprecated PR comments belong in the tab-scoped comments rail. */
  prCommentCount?: number | null;
  /** @deprecated Connection state no longer changes timeline event semantics. */
  githubConnected?: boolean;
  activeHourStarts?: readonly string[];
  activeColumnGrid?: { originMs: number; scale: TimelineScaleType };
  alignToTimelineColumns?: boolean;
  range?: TimeRange | null;
  activeRow?: number | null;
  onScrub?: (t: string) => void;
  onScrubRow?: (row: number, flash?: boolean) => void;
  className?: string;
};

export const TimelineEventDotRail = memo(function TimelineEventDotRail({
  traceItems,
  mergedAt,
  openedAt,
  commits,
  prNumber,
  pullRequests,
  activeHourStarts,
  activeColumnGrid,
  alignToTimelineColumns = false,
  range,
  activeRow,
  onScrub,
  onScrubRow,
  className,
}: TimelineEventDotRailProps) {
  const dots = useMemo(
    () => [
      ...deriveTraceEventDots(traceItems),
      ...deriveTimelineLifecycleDots({
        mergedAt: mergedAt ?? null,
        prNumber: prNumber ?? null,
        openedAt: openedAt ?? null,
        commits: commits ?? [],
        pullRequests: pullRequests ?? [],
      }),
    ],
    [traceItems, mergedAt, prNumber, openedAt, commits, pullRequests]
  );
  const activeHourSet = useMemo(
    () => (activeHourStarts ? new Set(activeHourStarts) : null),
    [activeHourStarts]
  );
  const axis = useMemo(() => {
    if (range) {
      return range;
    }
    if (alignToTimelineColumns) {
      return columnAlignedRangeForDots(dots, activeHourSet, activeColumnGrid);
    }
    const stamps = dots
      .filter((dot) =>
        isDotInActiveColumn(dot, activeHourSet, activeColumnGrid)
      )
      .map((dot) => dot.t);
    return timeRange(stamps, stamps);
  }, [activeColumnGrid, activeHourSet, alignToTimelineColumns, range, dots]);

  const railItems = useMemo<
    TimelineMarkerInput<TimelineEventMarkerPayload>[]
  >(() => {
    if (!axis) {
      return [];
    }
    return dots.flatMap((dot, i) => {
      const ms = Date.parse(dot.t);
      if (Number.isNaN(ms)) {
        return [];
      }
      if (!isDotInActiveColumn(dot, activeHourSet, activeColumnGrid)) {
        return [];
      }
      return [
        {
          id: getEventDotKey(dot, i),
          label: dot.label,
          leftPct: markerLeftPct({
            alignToColumn: alignToTimelineColumns,
            axis,
            grid: activeColumnGrid,
            timeMs: ms,
          }),
          payload: { dot },
          row: dot.row,
          semantic: COLOR_SEMANTIC[dot.color],
          sourceOrder: i,
          stableOrderKey: getEventDotStableOrderKey(dot, i),
          timeMs: ms,
        },
      ];
    });
  }, [activeColumnGrid, activeHourSet, alignToTimelineColumns, axis, dots]);

  if (railItems.length === 0) {
    return null;
  }

  return (
    <div className={cn("bq-drail-wrap", className)}>
      <TimelineMarkerRail
        className="bq-drail"
        geometry={TIMELINE_EVENT_MARKER_GEOMETRY}
        items={railItems}
        layout="packed"
        renderCluster={(cluster) => (
          <EventCluster
            active={
              activeRow != null &&
              cluster.items.some((item) => item.payload.dot.row === activeRow)
            }
            cluster={cluster}
            key={cluster.id}
            onScrub={onScrub}
            onScrubRow={onScrubRow}
          />
        )}
        renderMarker={(marker) => (
          <EventDot
            active={
              activeRow != null && marker.item.payload.dot.row === activeRow
            }
            key={marker.id}
            marker={marker}
            onScrub={onScrub}
            onScrubRow={onScrubRow}
          />
        )}
      />
    </div>
  );
});
