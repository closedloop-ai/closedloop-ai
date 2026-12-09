"use client";

import type {
  ActivityBucket,
  SessionSpan,
} from "@repo/api/src/types/agent-session";
import { getRowPercent } from "@repo/app/agents/components/detail/activity-bucket-rendering";
import { resolveTimelinePeakColumnCost } from "@repo/app/agents/lib/session-timeline-peak";
import {
  hasProducerBinBounds,
  type ProjectedTimeline,
  projectSessionTimeline,
  resolveBinMidpointMs,
} from "@repo/app/agents/lib/session-timeline-projection";
import {
  type ActivityMarker,
  getSessionSpan,
} from "@repo/app/shared/components/session-trace/timeline-axis";
import {
  resolveTimelineColumnIndex,
  TIMELINE_VISIBLE_COLUMNS,
  TimelineScale,
  timelineColumnStartMs,
} from "@repo/app/shared/lib/timeline-column-clock";
import {
  clampTimelineWindowStart,
  defaultTimelineScale,
  followTimelineWindowStart,
  recentreWindowStartForScale,
  resolveTimelineScaleGeometry,
  type TimelineScaleGeometry,
} from "@repo/app/shared/lib/timeline-scale";
import { useCallback, useMemo, useState } from "react";
import {
  buildTimelineModelColors,
  buildTimelineStacks,
  TimelineStackGrouping as StackGrouping,
  type TimelineStackGrouping,
  type TimelineStackSegment,
} from "../lib/session-timeline-stacks";

export type SessionTimelineScaleState = {
  readonly columnLimitDots: readonly ActivityMarker[];
  readonly columnMarkers: readonly ActivityMarker[];
  readonly columns: readonly ActivityBucket[];
  readonly herePercent: number | null;
  readonly peakColumnCost: number | null;
  readonly controls: {
    readonly grouping: TimelineStackGrouping;
    readonly scale: TimelineScale;
    readonly setGrouping: (grouping: TimelineStackGrouping) => void;
    readonly setScale: (scale: TimelineScale) => void;
  } | null;
  readonly scrubber: {
    readonly onPositionChange: (column: number) => void;
    readonly position: number;
    readonly totalColumns: number;
  } | null;
  readonly stacks: TimelineStackSegment[][] | null;
  readonly subColumnSource: boolean;
  readonly windowedAxis: {
    readonly span: SessionSpan;
  } | null;
};

export function useSessionTimelineScale({
  activeRow,
  activeRowMs,
  limitDotEvents,
  markers,
  buckets,
  ownerLabel,
  sourceWindow,
}: {
  activeRow: number | null;
  activeRowMs: number | null;
  buckets: readonly ActivityBucket[];
  limitDotEvents: readonly ActivityMarker[];
  markers: readonly ActivityMarker[];
  ownerLabel: string;
  sourceWindow: { endMs: number; startMs: number } | null;
}): SessionTimelineScaleState {
  const source = useMemo(
    () =>
      sourceWindow == null || !hasProducerBinBounds(buckets)
        ? null
        : {
            buckets,
            endMs: sourceWindow.endMs,
            startMs: sourceWindow.startMs,
          },
    [buckets, sourceWindow]
  );
  const [chosenScale, setChosenScale] = useState<TimelineScale | null>(null);
  const scale =
    chosenScale ??
    (source == null
      ? TimelineScale.FiveMinutes
      : defaultTimelineScale({ endMs: source.endMs, startMs: source.startMs }));
  const [windowStart, setWindowStartState] = useState(0);
  const [grouping, setGrouping] = useState<TimelineStackGrouping>(
    StackGrouping.TokenType
  );

  const [scrub, setScrub] = useState<{
    column: number;
    forRow: number | null;
  } | null>(null);

  const geometry =
    source == null
      ? null
      : resolveTimelineScaleGeometry({
          endMs: source.endMs,
          scale,
          startMs: source.startMs,
        });
  const rowColumn = resolveRowColumn({
    activeRow,
    activeRowMs,
    geometry,
    scale,
    source,
  });
  const activeColumn =
    scrub && scrub.forRow === activeRow ? scrub.column : rowColumn;
  const followedWindowStart =
    activeColumn == null || geometry == null
      ? clampTimelineWindowStart(windowStart, geometry?.maxWindowStart ?? 0)
      : followTimelineWindowStart({
          activeColumn,
          currentWindowStart: windowStart,
          maxWindowStart: geometry.maxWindowStart,
        });

  const projection = useMemo(
    () =>
      source == null
        ? null
        : projectSessionTimeline({
            limitDotEvents,
            markers,
            scale,
            source,
            windowStart: followedWindowStart,
          }),
    [followedWindowStart, limitDotEvents, markers, scale, source]
  );

  const modelColors = useMemo(
    () => buildTimelineModelColors(buckets),
    [buckets]
  );

  const stacks = useMemo(
    () =>
      projection == null
        ? EMPTY_STACKS
        : buildTimelineStacks({
            buckets: projection.buckets,
            grouping,
            modelColors,
            ownerLabel,
          }),
    [grouping, modelColors, ownerLabel, projection]
  );

  const peakColumnCost = useMemo(
    () =>
      source == null ? null : resolveTimelinePeakColumnCost({ scale, source }),
    [scale, source]
  );

  const setPosition = useCallback(
    (column: number) => setScrub({ column, forRow: activeRow }),
    [activeRow]
  );

  const setScale = useCallback(
    (nextScale: TimelineScale) => {
      if (source == null) {
        return;
      }
      const current = resolveTimelineScaleGeometry({
        endMs: source.endMs,
        scale,
        startMs: source.startMs,
      });
      const visibleMidpointMs = midpointOfColumns({
        firstColumn: followedWindowStart,
        lastColumn: followedWindowStart + TIMELINE_VISIBLE_COLUMNS,
        originMs: current.originMs,
        scale,
      });
      const next = resolveTimelineScaleGeometry({
        endMs: source.endMs,
        scale: nextScale,
        startMs: source.startMs,
      });
      if (activeColumn != null) {
        const instantMs = midpointOfColumns({
          firstColumn: activeColumn,
          lastColumn: activeColumn + 1,
          originMs: current.originMs,
          scale,
        });
        setScrub({
          column: Math.max(
            0,
            Math.min(
              next.totalColumns - 1,
              resolveTimelineColumnIndex({
                instantMs,
                originMs: next.originMs,
                scale: nextScale,
              })
            )
          ),
          forRow: activeRow,
        });
      }
      setChosenScale(nextScale);
      setWindowStartState(
        recentreWindowStartForScale({
          endMs: source.endMs,
          nextScale,
          startMs: source.startMs,
          visibleMidpointMs,
        })
      );
    },
    [activeColumn, activeRow, followedWindowStart, scale, source]
  );

  if (projection == null) {
    return {
      columnLimitDots: limitDotEvents,
      columnMarkers: markers,
      columns: buckets,
      controls: null,
      herePercent: activeRow == null ? null : getRowPercent(activeRow, buckets),
      peakColumnCost: null,
      scrubber: null,
      stacks: null,
      subColumnSource: false,
      windowedAxis: null,
    };
  }
  return {
    columnLimitDots: projection.limitDotEvents,
    columnMarkers: projection.markers,
    columns: projection.buckets,
    controls: { grouping, scale, setGrouping, setScale },
    herePercent: getHerePercent(activeColumn, projection.windowStart),
    peakColumnCost,
    scrubber:
      projection.maxWindowStart > 0
        ? {
            onPositionChange: setPosition,
            position: Math.max(
              0,
              Math.min(projection.totalColumns - 1, activeColumn ?? 0)
            ),
            totalColumns: projection.totalColumns,
          }
        : null,
    stacks,
    subColumnSource: projection.subColumnSource,
    windowedAxis: getWindowedAxis(projection),
  };
}

function resolveRowColumn({
  activeRow,
  activeRowMs,
  geometry,
  scale,
  source,
}: {
  activeRow: number | null;
  activeRowMs: number | null;
  geometry: TimelineScaleGeometry | null;
  scale: TimelineScale;
  source: {
    buckets: readonly ActivityBucket[];
    endMs: number;
    startMs: number;
  } | null;
}): number | null {
  if (activeRow == null || geometry == null || source == null) {
    return null;
  }
  const instantMs =
    activeRowMs != null && Number.isFinite(activeRowMs)
      ? activeRowMs
      : resolveBinInstantMs(activeRow, source.buckets);
  if (instantMs == null) {
    return null;
  }
  return Math.max(
    0,
    Math.min(
      geometry.totalColumns - 1,
      resolveTimelineColumnIndex({
        instantMs,
        originMs: geometry.originMs,
        scale,
      })
    )
  );
}

function resolveBinInstantMs(
  activeRow: number,
  buckets: readonly ActivityBucket[]
): number | null {
  let binIndex = 0;
  for (const [index, bucket] of buckets.entries()) {
    if (bucket.tl0 != null && bucket.tl0 <= activeRow) {
      binIndex = index;
    }
  }
  const bin = buckets[binIndex];
  return bin == null ? null : resolveBinMidpointMs(bin);
}

function midpointOfColumns({
  firstColumn,
  lastColumn,
  originMs,
  scale,
}: {
  firstColumn: number;
  lastColumn: number;
  originMs: number;
  scale: TimelineScale;
}): number {
  const startMs = timelineColumnStartMs({
    columnIndex: firstColumn,
    originMs,
    scale,
  });
  const endMs = timelineColumnStartMs({
    columnIndex: lastColumn,
    originMs,
    scale,
  });
  return startMs + (endMs - startMs) / 2;
}

function getHerePercent(
  activeColumn: number | null,
  windowStart: number
): number | null {
  if (activeColumn == null) {
    return null;
  }
  const visibleIndex = activeColumn - windowStart;
  if (visibleIndex < 0 || visibleIndex >= TIMELINE_VISIBLE_COLUMNS) {
    return null;
  }
  return ((visibleIndex + 0.5) / TIMELINE_VISIBLE_COLUMNS) * 100;
}

function getWindowedAxis(projection: ProjectedTimeline): {
  span: SessionSpan;
} {
  const start = new Date(projection.windowStartMs);
  const end = new Date(projection.windowEndMs);
  return { span: getSessionSpan({ end, start, window: null }) };
}

const EMPTY_STACKS: TimelineStackSegment[][] = [];
