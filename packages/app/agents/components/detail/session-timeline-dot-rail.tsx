"use client";

import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { TraceScrollOutcome } from "@repo/app/agents/lib/trace-scroll-target";
import {
  type DotColor,
  getDotButtonLabel,
  getDotJumpRow,
  getDotShape,
  getDotShapeClassName,
} from "@repo/app/shared/components/session-trace/activity-dot-rendering";
import type { ActivityMarker } from "@repo/app/shared/components/session-trace/timeline-axis";
import {
  TimelineMarkerRail,
  TimelineMarkerTrigger,
} from "@repo/app/shared/components/timeline-marker-rail";
import { cn } from "@repo/design-system/lib/utils";
import { getBucketKey } from "./activity-bucket-rendering";
import {
  getTimelineTooltipAnchor,
  type TooltipAnchor,
} from "./viewport-tooltip";

export function SessionTimelineDotRail({
  buckets,
  cells,
  disabled,
  hoverDot,
  onHoverDot,
  onJump,
}: Readonly<{
  buckets: readonly ActivityBucket[];
  cells: readonly Record<DotColor, Omit<ActivityMarker, "x">[]>[];
  disabled: boolean;
  hoverDot: { bucketIndex: number; color: DotColor } | null;
  onHoverDot: (
    hover: {
      anchor: TooltipAnchor;
      bucketIndex: number;
      color: DotColor;
    } | null
  ) => void;
  onJump: (
    row: number | null,
    flash?: boolean,
    missingRowOutcome?: TraceScrollOutcome
  ) => void;
}>) {
  return (
    <TimelineMarkerRail
      className="sd3-drail"
      columns={cells.map((cell, bucketIndex) => ({
        id: `dots-${getBucketKey(buckets[bucketIndex], bucketIndex)}`,
        markers: DOT_ORDER.flatMap((color) =>
          cell[color].length > 0
            ? [
                {
                  bucketIndex,
                  color,
                  dotRow: getDotJumpRow(cell[color]),
                },
              ]
            : []
        ),
      }))}
      layout="bucketed"
      renderColumn={(column, children) => (
        <div className="sd3-dcell" key={column.id}>
          {children}
        </div>
      )}
      renderMarker={(marker) => (
        <TimelineDot
          bucketIndex={marker.bucketIndex}
          color={marker.color}
          disabled={disabled}
          dotRow={marker.dotRow}
          hot={
            hoverDot?.bucketIndex === marker.bucketIndex &&
            hoverDot.color === marker.color
          }
          key={marker.color}
          onHoverDot={onHoverDot}
          onJump={onJump}
        />
      )}
    />
  );
}

function TimelineDot({
  bucketIndex,
  color,
  disabled,
  dotRow,
  hot,
  onHoverDot,
  onJump,
}: Readonly<{
  bucketIndex: number;
  color: DotColor;
  disabled: boolean;
  dotRow: number | null;
  hot: boolean;
  onHoverDot: (
    hover: {
      anchor: TooltipAnchor;
      bucketIndex: number;
      color: DotColor;
    } | null
  ) => void;
  onJump: (
    row: number | null,
    flash?: boolean,
    missingRowOutcome?: TraceScrollOutcome
  ) => void;
}>) {
  const dotNoJump = dotRow == null;
  return (
    <TimelineMarkerTrigger
      ariaDisabled={dotNoJump}
      ariaLabel={getDotButtonLabel(color, dotNoJump)}
      className={cn(
        `sd3-dot d-${color}`,
        getDotShapeClassName(color),
        hot && "hot",
        dotNoJump && "no-jump"
      )}
      data-shape={getDotShape(color)}
      disabled={disabled}
      onClick={() => {
        onJump(dotRow, true, TraceScrollOutcome.Unresolvable);
      }}
      onMouseEnter={(event) =>
        onHoverDot({
          anchor: getTimelineTooltipAnchor(event.currentTarget),
          bucketIndex,
          color,
        })
      }
      onMouseLeave={() => onHoverDot(null)}
    />
  );
}

const DOT_ORDER: DotColor[] = ["b", "g", "r"];
