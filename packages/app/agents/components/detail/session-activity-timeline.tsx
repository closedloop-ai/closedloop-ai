"use client";

import type {
  ActivityBucket,
  SessionSpan,
} from "@repo/api/src/types/agent-session";
import {
  getBucketCost,
  getBucketJumpBlock,
  getUnreadFromIndex,
} from "@repo/app/agents/components/detail/activity-bucket-rendering";
import {
  buildBucketAccessibleCosts,
  buildBucketBarLabels,
  getPeakBucketIndex,
  SessionTimelineBarLabels,
} from "@repo/app/agents/components/detail/session-timeline-bar-labels";
import { SessionTimelineBars } from "@repo/app/agents/components/detail/session-timeline-bars";
import {
  SessionTimelineControls,
  SessionTimelineScrubber,
} from "@repo/app/agents/components/detail/session-timeline-controls";
import { SessionTimelineDotRail } from "@repo/app/agents/components/detail/session-timeline-dot-rail";
import {
  SessionTimelineHeading,
  SessionTimelineRegion,
} from "@repo/app/agents/components/detail/session-timeline-header";
import { SessionTimelineLegend } from "@repo/app/agents/components/detail/session-timeline-legend";
import type { SessionTimelineSummarySession } from "@repo/app/agents/components/detail/session-timeline-summary";
import {
  type SessionTimelineScaleState,
  useSessionTimelineScale,
} from "@repo/app/agents/hooks/use-session-timeline-scale";
import type { TraceRowBucketWindow } from "@repo/app/agents/lib/timeline-row-space";
import type { TraceScrollOutcome } from "@repo/app/agents/lib/trace-scroll-target";
import {
  type ActivityMarker,
  SessionTimelineAxis,
} from "@repo/app/shared/components/session-trace/timeline-axis";
import type { TimelinePeakBucket } from "@repo/app/shared/components/timeline-peak-bucket-fact";
import {
  TRACE_EVENTS_TRUNCATED_CAPTION,
  TRACE_TOO_MANY_EVENTS_TO_PLOT,
  TRACE_UNREAD_TAIL_LEGEND,
} from "@repo/app/shared/lib/trace-truncation-copy";
import { useMemo, useState } from "react";
import { buildDotCells } from "./session-timeline-dot-cells";
import {
  type HoverBucket,
  type HoverDot,
  SessionTimelineHoverCards,
  withStackBreakdown,
} from "./session-timeline-strip-parts";

export function SessionActivityTimeline({
  activeRow,
  activeRowMs,
  axisDurationLabel,
  barCostsUnpublished,
  buckets,
  costUnmeasured = false,
  legendId,
  disabled = false,
  eventsTruncated,
  isRowInReadTranscript,
  limitDotEvents,
  markers,
  onJump,
  ownerLabel,
  pinChartRows = false,
  sourceWindow,
  span,
  summarySession,
}: Readonly<{
  activeRow: number | null;
  activeRowMs: number | null;
  axisDurationLabel: string;
  barCostsUnpublished: boolean;
  buckets: ActivityBucket[];
  costUnmeasured?: boolean;
  legendId?: string;
  disabled?: boolean;
  eventsTruncated?: true;
  isRowInReadTranscript: (
    row: number,
    bucketWindow?: TraceRowBucketWindow
  ) => boolean;
  limitDotEvents: ActivityMarker[];
  markers: ActivityMarker[];
  onJump: (
    row: number | null,
    flash?: boolean,
    missingRowOutcome?: TraceScrollOutcome,
    bucketWindow?: TraceRowBucketWindow
  ) => void;
  ownerLabel: string;
  pinChartRows?: boolean;
  sourceWindow: { endMs: number; startMs: number } | null;
  span: SessionSpan;
  summarySession: SessionTimelineSummarySession;
}>) {
  const [hoverBucket, setHoverBucket] = useState<HoverBucket | null>(null);
  const [hoverDot, setHoverDot] = useState<HoverDot | null>(null);
  const timelineScale = useSessionTimelineScale({
    activeRow,
    activeRowMs,
    buckets,
    limitDotEvents,
    markers,
    ownerLabel,
    sourceWindow,
  });
  const { columnLimitDots, columnMarkers, columns } = timelineScale;
  const maxCost = Math.max(0.01, ...columns.map(getBucketCost));
  const cells = buildDotCells(columnMarkers, columnLimitDots, columns.length);
  const hoverIndex = hoverBucket?.index ?? null;
  const hoveredBucket = hoverBucket == null ? null : columns[hoverBucket.index];
  const hoveredEvents =
    hoverDot == null ? null : cells[hoverDot.bucketIndex]?.[hoverDot.color];
  const hoveredSegments =
    hoverIndex == null ? undefined : timelineScale.stacks?.[hoverIndex];
  const jumpBlocks = useMemo(
    () =>
      columns.map((bucket) =>
        getBucketJumpBlock(bucket, isRowInReadTranscript)
      ),
    [columns, isRowInReadTranscript]
  );
  const unreadFromIndex = getUnreadFromIndex(columns, eventsTruncated === true);
  const barLabels = buildBucketBarLabels({
    buckets: columns,
    costsSynthesized: barCostsUnpublished,
    maxCost,
    unreadFromIndex,
  });
  const barAccessibleCosts = withStackBreakdown(
    buildBucketAccessibleCosts({
      buckets: columns,
      costsSynthesized: barCostsUnpublished,
    }),
    timelineScale.stacks,
    { costUnmeasured, costsUnpublished: barCostsUnpublished }
  );
  const herePercent = timelineScale.herePercent;
  const peakBucket = resolvePeakBucket(timelineScale, barCostsUnpublished);

  const regionClassName = pinChartRows ? "sd3-timeline-pinned" : undefined;

  if (buckets.length === 0) {
    return (
      <SessionTimelineRegion
        className={regionClassName}
        describedById={legendId}
      >
        <div className="sd3-actbar">
          <SessionTimelineHeading
            peakBucket={peakBucket}
            summarySession={summarySession}
          />
          <p className="text-muted-foreground text-sm">
            {eventsTruncated
              ? TRACE_TOO_MANY_EVENTS_TO_PLOT
              : "No activity recorded for this session."}
          </p>
        </div>
      </SessionTimelineRegion>
    );
  }

  const chartRows = (
    <>
      <div className="sd3-bars2-wrap">
        {herePercent == null ? null : (
          <div
            aria-hidden
            className="tl-here"
            style={{ left: `${herePercent}%` }}
          />
        )}
        <SessionTimelineBarLabels
          labels={barLabels}
          peakIndex={getPeakBucketIndex(columns)}
        />
        <SessionTimelineBars
          accessibleCosts={barAccessibleCosts}
          buckets={columns}
          costUnmeasured={costUnmeasured}
          disabled={disabled}
          hoverIndex={hoverIndex}
          jumpBlocks={jumpBlocks}
          maxCost={maxCost}
          onHover={setHoverBucket}
          onJump={onJump}
          stacks={timelineScale.stacks}
          unreadFromIndex={unreadFromIndex}
        />

        <SessionTimelineDotRail
          buckets={columns}
          cells={cells}
          disabled={disabled}
          hoverDot={hoverDot}
          onHoverDot={setHoverDot}
          onJump={onJump}
        />

        <SessionTimelineHoverCards
          block={hoverIndex == null ? null : (jumpBlocks[hoverIndex] ?? null)}
          costsUnpublished={barCostsUnpublished}
          costUnmeasured={costUnmeasured}
          grouping={timelineScale.controls?.grouping}
          hoverBucket={hoverBucket}
          hoverDot={hoverDot}
          hoveredBucket={hoveredBucket}
          hoveredEvents={hoveredEvents}
          segments={hoveredSegments}
        />
      </div>
      <SessionTimelineAxis
        axisDurationLabel={axisDurationLabel}
        span={timelineScale.windowedAxis?.span ?? span}
      />
    </>
  );

  return (
    <SessionTimelineRegion className={regionClassName} describedById={legendId}>
      <div className="sd3-actbar">
        <SessionTimelineHeading
          peakBucket={peakBucket}
          summarySession={summarySession}
        />
        {timelineScale.controls ? (
          <SessionTimelineControls
            grouping={timelineScale.controls.grouping}
            onGroupingChange={timelineScale.controls.setGrouping}
            onScaleChange={timelineScale.controls.setScale}
            scale={timelineScale.controls.scale}
            subColumnSource={timelineScale.subColumnSource}
          />
        ) : null}
        <SessionTimelineLegend
          buckets={columns}
          cells={cells}
          costUnmeasured={costUnmeasured}
          stacks={timelineScale.stacks}
        />
        {pinChartRows ? (
          <div className="sd3-stickyhead is-sticky">{chartRows}</div>
        ) : (
          chartRows
        )}
        {timelineScale.scrubber ? (
          <SessionTimelineScrubber
            onPositionChange={timelineScale.scrubber.onPositionChange}
            position={timelineScale.scrubber.position}
            totalColumns={timelineScale.scrubber.totalColumns}
          />
        ) : null}
        {eventsTruncated ? (
          <p className="text-muted-foreground text-xs">
            {unreadFromIndex < columns.length
              ? TRACE_UNREAD_TAIL_LEGEND
              : TRACE_EVENTS_TRUNCATED_CAPTION}
          </p>
        ) : null}
      </div>
    </SessionTimelineRegion>
  );
}

function resolvePeakBucket(
  timelineScale: SessionTimelineScaleState,
  barCostsUnpublished: boolean
): TimelinePeakBucket | null {
  if (timelineScale.controls == null) {
    return null;
  }
  return {
    costUsd: barCostsUnpublished ? null : timelineScale.peakColumnCost,
    scale: timelineScale.controls.scale,
  };
}
