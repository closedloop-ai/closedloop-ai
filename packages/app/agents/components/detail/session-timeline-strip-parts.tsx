"use client";

import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type {
  TimelineStackGrouping,
  TimelineStackSegment,
} from "@repo/app/agents/lib/session-timeline-stacks";
import {
  type DotColor,
  getDotJumpRow,
  getDotLabel,
} from "@repo/app/shared/components/session-trace/activity-dot-rendering";
import type { ActivityMarker } from "@repo/app/shared/components/session-trace/timeline-axis";
import { SessionTimelineMarkSwatch } from "@repo/app/shared/components/session-trace/timeline-mark-swatch";
import {
  formatBucketTooltipTotal,
  type getBucketJumpBlock,
} from "./activity-bucket-rendering";
import { ActivityBucketTooltip } from "./activity-bucket-tooltip";
import {
  type TooltipAnchor,
  useViewportTooltipStyle,
  ViewportTooltipPortal,
} from "./viewport-tooltip";

export type TimelineDotEvent = Omit<ActivityMarker, "x">;

export type HoverBucket = {
  anchor: TooltipAnchor;
  index: number;
};

export type HoverDot = {
  anchor: TooltipAnchor;
  bucketIndex: number;
  color: DotColor;
};

export function EventDotTooltip({
  anchor,
  color,
  events,
}: Readonly<{
  anchor: TooltipAnchor;
  color: DotColor;
  events: TimelineDotEvent[];
}>) {
  const { placement, ref, style } = useViewportTooltipStyle(anchor);
  return (
    <ViewportTooltipPortal>
      <div
        className="sd3-tip sd3-tip-mk"
        data-placement={placement}
        ref={ref}
        style={style}
      >
        <div className="sd3-tip-mkhead">
          <span className="sd3-tip-mklabel">
            <SessionTimelineMarkSwatch
              className="sd3-tip-swatch"
              color={color}
            />
            <span className="sd3-tip-mklabel-text">{getDotLabel(color)}</span>
          </span>
          {events.length > 1 ? (
            <span className="sd3-tip-mktime">{events.length} events</span>
          ) : null}
        </div>
        <div className="sd3-tip-list">
          {events.map((event) => (
            <div
              className="sd3-tip-li"
              key={`${event.kind}-${event.t}-${event.tl}`}
            >
              <span className="sd3-tip-lt mono">{event.t}</span>
              <span className="sd3-tip-lk">{event.kind}</span>
              <span className="sd3-tip-ll">{event.label}</span>
            </div>
          ))}
        </div>
        {getDotJumpRow(events) === null ? null : (
          <div className="sd3-tip-meta">
            click the dot to jump to {events.length > 1 ? "the first" : "this"}{" "}
            in the trace
          </div>
        )}
      </div>
    </ViewportTooltipPortal>
  );
}

export function SessionTimelineHoverCards({
  block,
  costsUnpublished,
  costUnmeasured,
  grouping,
  hoverBucket,
  hoverDot,
  hoveredBucket,
  hoveredEvents,
  segments,
}: Readonly<{
  block: ReturnType<typeof getBucketJumpBlock>;
  costsUnpublished: boolean;
  costUnmeasured: boolean;
  grouping?: TimelineStackGrouping;
  hoverBucket: HoverBucket | null;
  hoverDot: HoverDot | null;
  hoveredBucket: ActivityBucket | null;
  hoveredEvents: TimelineDotEvent[] | null | undefined;
  segments?: readonly TimelineStackSegment[];
}>) {
  if (hoverDot) {
    return hoveredEvents && hoveredEvents.length > 0 ? (
      <EventDotTooltip
        anchor={hoverDot.anchor}
        color={hoverDot.color}
        events={hoveredEvents}
      />
    ) : null;
  }
  if (hoverBucket && hoveredBucket) {
    return (
      <ActivityBucketTooltip
        anchor={hoverBucket.anchor}
        block={block}
        bucket={hoveredBucket}
        costsUnpublished={costsUnpublished}
        costUnmeasured={costUnmeasured}
        grouping={grouping}
        segments={segments}
      />
    );
  }
  return null;
}

export function withStackBreakdown(
  costs: (string | null)[],
  stacks: TimelineStackSegment[][] | null,
  provenance: Readonly<{
    costsUnpublished?: boolean;
    costUnmeasured?: boolean;
  }> = {}
): (string | null)[] {
  const { costsUnpublished = false, costUnmeasured = false } = provenance;
  if (!stacks || costUnmeasured) {
    return costs;
  }
  return costs.map((cost, index) => {
    const segments = stacks[index];
    if (!segments || segments.length === 0) {
      return cost;
    }
    const breakdown = segments
      .map((segment) =>
        costsUnpublished
          ? segment.label
          : `${segment.label} ${formatBucketTooltipTotal(segment.value)}`
      )
      .join(", ");
    return cost == null ? breakdown : `${cost}, ${breakdown}`;
  });
}
