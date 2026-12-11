"use client";

import { formatCostPrecise } from "@repo/app/shared/lib/format-utils";
import { cn } from "@repo/design-system/lib/utils";
import { type ReactNode, useMemo, useState } from "react";
import type { TimelineColumn } from "../../lib/sessions-timeline/timeline-model";
import { formatClock } from "../../lib/sessions-timeline/timeline-range";
import {
  formatTimelineBarLabel,
  formatTimelineSegmentCost,
  formatTimelineTokens,
  TIMELINE_TOKEN_PARTS,
  timelineBarHeightPercent,
} from "./pr-activity-timeline-helpers";
import {
  type TimelineTipAnchor,
  TimelineTipPortal,
  tipAnchorFromElement,
} from "./timeline-tip-portal";

export function TimelineChart({
  columns,
  maxTotal,
  startMs,
  endMs,
  activeHourStart,
  activeFraction,
  onScrubHour,
  children,
}: {
  columns: TimelineColumn[];
  maxTotal: number;
  startMs: number | null;
  endMs: number | null;
  activeHourStart?: string | null;
  activeFraction?: number | null;
  onScrubHour?: (hourStart: string) => void;
  children?: ReactNode;
}) {
  const [hover, setHover] = useState<{
    index: number;
    anchor: TimelineTipAnchor;
  } | null>(null);
  const hoverIndex = hover?.index ?? null;
  const hoverColumn = hoverIndex == null ? null : columns[hoverIndex];
  const barRenderData = useMemo(
    () => columns.map((column) => buildTimelineBarRenderData(column, maxTotal)),
    [columns, maxTotal]
  );

  return (
    <>
      <div className="bq-bars-wrap">
        {activeFraction == null ? null : (
          <div
            aria-hidden
            className="tl-here"
            style={{
              left: `${Math.min(100, Math.max(0, activeFraction * 100))}%`,
            }}
          />
        )}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: container only clears the hover tooltip; bars carry the interactivity */}
        {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: container only clears the hover tooltip; bars carry the interactivity */}
        <div className="bq-bars" onMouseLeave={() => setHover(null)}>
          {barRenderData.map((bar, index) => (
            <TimelineBar
              active={
                activeHourStart != null &&
                bar.column.hourStart === activeHourStart
              }
              ariaLabel={bar.ariaLabel}
              column={bar.column}
              heightPercent={bar.heightPercent}
              hovered={hoverIndex === index}
              key={bar.column.hourStart}
              onHover={(anchor) => setHover({ anchor, index })}
              onLeave={() => setHover(null)}
              onScrubHour={onScrubHour}
              segmentHeights={bar.segmentHeights}
            />
          ))}
        </div>
        {hover && hoverColumn && !hoverColumn.isGap ? (
          <BarTip anchor={hover.anchor} column={hoverColumn} />
        ) : null}
      </div>

      {children}

      {startMs != null && endMs != null ? (
        <div className="bq-axis">
          <span className="font-mono">{formatClock(startMs)}</span>
          <span className="font-mono">{formatClock(endMs)}</span>
        </div>
      ) : null}
    </>
  );
}

function BarTip({
  column,
  anchor,
}: {
  column: TimelineColumn;
  anchor: TimelineTipAnchor;
}) {
  return (
    <TimelineTipPortal anchor={anchor}>
      <div className="bq-tip-h">
        <b>{formatClock(Date.parse(column.hourStart))}</b>
        <span className="font-mono">{formatCostPrecise(column.total)}</span>
      </div>
      {column.segments.map((segment) => (
        <div className="bq-tip-srow" key={segment.key}>
          <div className="bq-tip-row">
            <span className="bq-tip-sw" style={{ background: segment.color }} />
            <span className="bq-tip-name">{segment.label}</span>
            <span className="bq-tip-tok font-mono">
              {formatTimelineSegmentCost(segment)}
            </span>
          </div>
          <div className="bq-tip-split">
            <span className="bq-tip-splitlabel">Tokens</span>
            {TIMELINE_TOKEN_PARTS.map((part) => (
              <span className="bq-tip-sp" key={part.key}>
                <span
                  className="bq-tip-spdot"
                  style={{ background: part.color }}
                />
                <span className="bq-tip-spk">{part.label}</span>
                <span className="bq-tip-spv font-mono">
                  {formatTimelineTokens(segment[part.key])}
                </span>
              </span>
            ))}
          </div>
        </div>
      ))}
    </TimelineTipPortal>
  );
}

function TimelineBar({
  column,
  heightPercent,
  hovered,
  active,
  ariaLabel,
  segmentHeights,
  onScrubHour,
  onHover,
  onLeave,
}: {
  column: TimelineColumn;
  heightPercent: number;
  hovered: boolean;
  active: boolean;
  ariaLabel: string;
  segmentHeights: readonly TimelineSegmentRenderData[];
  onScrubHour?: (hourStart: string) => void;
  onHover: (anchor: TimelineTipAnchor) => void;
  onLeave: () => void;
}) {
  const classes = cn(
    "bq-bar",
    column.isGap && "idle",
    (hovered || active) && "hot"
  );
  const segments = segmentHeights.map(
    ({ heightPercent: segmentHeight, segment }) => (
      <i
        data-actor-key={segment.key}
        key={segment.key}
        style={{
          height: `${segmentHeight}%`,
          background: segment.color,
        }}
      />
    )
  );
  const dataConcurrent = column.hasConcurrency ? "true" : undefined;
  const dataGap = column.isGap ? "true" : undefined;

  if (onScrubHour) {
    return (
      <button
        aria-label={ariaLabel}
        className={classes}
        data-concurrent={dataConcurrent}
        data-gap={dataGap}
        onBlur={onLeave}
        onClick={() => onScrubHour(column.hourStart)}
        onFocus={(event) => onHover(tipAnchorFromElement(event.currentTarget))}
        onMouseEnter={(event) =>
          onHover(tipAnchorFromElement(event.currentTarget))
        }
        style={{ height: `${heightPercent}%` }}
        type="button"
      >
        {segments}
      </button>
    );
  }

  return (
    <div
      className={classes}
      data-concurrent={dataConcurrent}
      data-gap={dataGap}
      style={{ height: `${heightPercent}%` }}
    >
      {segments}
    </div>
  );
}

function segmentHeightPercent(
  segment: TimelineColumn["segments"][number],
  column: TimelineColumn,
  activityOnlyCount: number
): number {
  if (column.total > 0 && activityOnlyCount > 0) {
    const reservedPercent = Math.min(
      MAX_ACTIVITY_ONLY_RESERVE_PERCENT,
      activityOnlyCount * ACTIVITY_ONLY_SEGMENT_PERCENT
    );
    if (segment.value <= 0) {
      return reservedPercent / activityOnlyCount;
    }
    return (segment.value / column.total) * (100 - reservedPercent);
  }
  if (column.total > 0) {
    return (segment.value / column.total) * 100;
  }
  return 100 / Math.max(1, column.segments.length);
}

const ACTIVITY_ONLY_SEGMENT_PERCENT = 8;
const MAX_ACTIVITY_ONLY_RESERVE_PERCENT = 50;

function buildTimelineBarRenderData(
  column: TimelineColumn,
  maxTotal: number
): TimelineBarRenderData {
  const activityOnlyCount = countActivityOnlySegments(column);
  return {
    ariaLabel: formatTimelineBarLabel(column),
    column,
    heightPercent: timelineBarHeightPercent(column, maxTotal),
    segmentHeights: column.segments.map((segment) => ({
      heightPercent: segmentHeightPercent(segment, column, activityOnlyCount),
      segment,
    })),
  };
}

function countActivityOnlySegments(column: TimelineColumn): number {
  let count = 0;
  for (const segment of column.segments) {
    if (segment.value <= 0) {
      count += 1;
    }
  }
  return count;
}

type TimelineBarRenderData = {
  ariaLabel: string;
  column: TimelineColumn;
  heightPercent: number;
  segmentHeights: readonly TimelineSegmentRenderData[];
};

type TimelineSegmentRenderData = {
  heightPercent: number;
  segment: TimelineColumn["segments"][number];
};
