"use client";

import {
  TimelineMarkerStaticTarget,
  TimelineMarkerTrigger,
} from "@repo/app/shared/components/timeline-marker-rail";
import {
  getBranchTimelineMarkerGeometry,
  getPackedTimelineMarkerStyle,
  type PackedTimelineCluster,
  type PackedTimelineMarker,
} from "@repo/app/shared/lib/timeline-marker-packing";
import {
  getTimelineMarkerSemanticToken,
  TimelineMarkerSemantic,
  type TimelineMarkerSemantic as TimelineMarkerSemanticType,
} from "@repo/app/shared/lib/timeline-marker-semantics";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import { formatClock } from "../../lib/sessions-timeline/timeline-range";
import {
  getDotProvenanceLabel,
  type TimelineEventColor,
  type TimelineEventDot,
} from "./event-dot-rail-dots";

export type TimelineEventMarkerPayload = {
  dot: TimelineEventDot;
};

const COLOR_CLASS: Record<TimelineEventColor, string> = {
  blue: "d-blue",
  green: "d-green",
  red: "d-red",
};

export const COLOR_SEMANTIC: Record<
  TimelineEventColor,
  TimelineMarkerSemanticType
> = {
  blue: TimelineMarkerSemantic.HumanSteering,
  green: TimelineMarkerSemantic.Delivery,
  red: TimelineMarkerSemantic.FailureLimit,
};

const DOT_META: Record<TimelineEventColor, { label: string; color: string }> = {
  blue: {
    label: "Human steering",
    color: getTimelineMarkerSemanticToken(TimelineMarkerSemantic.HumanSteering),
  },
  green: { label: "Commits & PRs", color: "var(--success-foreground)" },
  red: {
    label: "Failures & limits",
    color: getTimelineMarkerSemanticToken(TimelineMarkerSemantic.FailureLimit),
  },
};

export const TIMELINE_EVENT_MARKER_GEOMETRY = getBranchTimelineMarkerGeometry();

export function EventDot({
  marker,
  active,
  onScrub,
  onScrubRow,
}: {
  marker: PackedTimelineMarker<TimelineEventMarkerPayload>;
  active: boolean;
  onScrub?: (t: string) => void;
  onScrubRow?: (row: number, flash?: boolean) => void;
}) {
  const dot = marker.item.payload.dot;
  const className = cn(COLOR_CLASS[dot.color], active && "hot");
  const style = getPackedTimelineMarkerStyle(marker);
  if (!(onScrub || onScrubRow)) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <TimelineMarkerStaticTarget
            className="bq-marker-trigger bq-marker-static"
            style={style}
          >
            <EventDotGlyph className={className} color={dot.color} />
          </TimelineMarkerStaticTarget>
        </TooltipTrigger>
        <DotTooltipContent dot={dot} />
      </Tooltip>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TimelineMarkerTrigger
          ariaLabel={dot.label}
          className={cn("bq-marker-trigger", active && "hot")}
          onClick={() => jumpToDot(dot, onScrub, onScrubRow)}
          style={style}
        >
          <EventDotGlyph className={className} color={dot.color} />
        </TimelineMarkerTrigger>
      </TooltipTrigger>
      <DotTooltipContent dot={dot} />
    </Tooltip>
  );
}

export function EventCluster({
  cluster,
  active,
  onScrub,
  onScrubRow,
}: {
  cluster: PackedTimelineCluster<TimelineEventMarkerPayload>;
  active: boolean;
  onScrub?: (t: string) => void;
  onScrubRow?: (row: number, flash?: boolean) => void;
}) {
  const dots = cluster.items.map((item) => item.payload.dot);
  const style = getPackedTimelineMarkerStyle(cluster);
  const label = `${dots.length} more timeline events near ${formatClock(
    cluster.items[0]?.timeMs ?? 0
  )}`;
  if (!(onScrub || onScrubRow)) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <TimelineMarkerStaticTarget
            className="bq-marker-trigger bq-marker-static"
            style={style}
          >
            <EventClusterGlyph active={active} dots={dots} />
          </TimelineMarkerStaticTarget>
        </TooltipTrigger>
        <DotClusterTooltipContent dots={dots} />
      </Tooltip>
    );
  }
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <TimelineMarkerTrigger
              ariaLabel={label}
              className={cn("bq-marker-trigger", active && "hot")}
              style={style}
            >
              <EventClusterGlyph active={active} dots={dots} />
            </TimelineMarkerTrigger>
          </PopoverTrigger>
        </TooltipTrigger>
        <DotClusterTooltipContent dots={dots} />
      </Tooltip>
      <DotClusterTipContent
        dots={dots}
        onScrub={onScrub}
        onScrubRow={onScrubRow}
      />
    </Popover>
  );
}

function EventDotGlyph({
  className,
  color,
}: {
  className: string;
  color: TimelineEventColor;
}) {
  return (
    <span
      className={cn("bq-dot", className)}
      style={{ background: DOT_META[color].color }}
    />
  );
}

function EventClusterGlyph({
  active,
  dots,
}: {
  active: boolean;
  dots: readonly TimelineEventDot[];
}) {
  return (
    <span
      className={cn("bq-dot bq-dot-cluster", active && "hot")}
      style={{ background: getClusterBackground(dots) }}
    />
  );
}

function DotTooltipContent({ dot }: { dot: TimelineEventDot }) {
  const meta = DOT_META[dot.color];
  return (
    <TooltipContent
      className="bq-tip-mk max-h-[min(60vh,360px)] w-auto overflow-y-auto border-0 bg-popover p-3 text-popover-foreground shadow-xl [&>[data-radix-popper-arrow]]:hidden [&>svg]:hidden"
      collisionPadding={12}
      side="top"
      sideOffset={6}
    >
      <div className="bq-tip-mkhead" style={{ color: meta.color }}>
        <span className="bq-tip-sw" style={{ background: meta.color }} />
        {meta.label}
      </div>
      <div className="bq-tip-list">
        <div className="bq-tip-li">
          <div className="bq-tip-litop">
            <span className="bq-tip-lt font-mono">
              {formatClock(Date.parse(dot.t))}
            </span>
            <span className="bq-tip-lt">{getDotProvenanceLabel(dot)}</span>
          </div>
          <span className="bq-tip-ll">{dot.label}</span>
        </div>
      </div>
    </TooltipContent>
  );
}

function DotClusterTooltipContent({
  dots,
}: {
  dots: readonly TimelineEventDot[];
}) {
  const header = getClusterTooltipHeader(dots);
  return (
    <TooltipContent
      className="bq-tip-mk max-h-[min(60vh,360px)] w-auto overflow-y-auto border-0 bg-popover p-3 text-popover-foreground shadow-xl [&>[data-radix-popper-arrow]]:hidden [&>svg]:hidden"
      collisionPadding={12}
      side="top"
      sideOffset={6}
    >
      <div className="bq-tip-mkhead" style={{ color: header.color }}>
        <span className="bq-tip-sw" style={{ background: header.color }} />
        {header.label}
      </div>
      <div className="bq-tip-list">
        {dots.map((dot, index) => {
          const meta = DOT_META[dot.color];
          return (
            <div
              className="bq-tip-li"
              key={`${dot.t}-${dot.row ?? `l${index}`}-${dot.label}`}
            >
              <div className="bq-tip-litop">
                <span
                  className="bq-tip-sw"
                  style={{ background: meta.color }}
                />
                <span className="bq-tip-name">{meta.label}</span>
                <span className="bq-tip-lt font-mono">
                  {formatClock(Date.parse(dot.t))}
                </span>
              </div>
              <span className="bq-tip-ll">{dot.label}</span>
            </div>
          );
        })}
      </div>
    </TooltipContent>
  );
}

function DotClusterTipContent({
  dots,
  onScrub,
  onScrubRow,
}: {
  dots: readonly TimelineEventDot[];
  onScrub?: (t: string) => void;
  onScrubRow?: (row: number, flash?: boolean) => void;
}) {
  return (
    <PopoverContent
      align="center"
      className="bq-tip-mk max-h-[min(70vh,420px)] w-auto overflow-y-auto p-3"
      collisionPadding={12}
      side="top"
      sideOffset={8}
    >
      <div className="bq-tip-mkhead">
        <span className="bq-tip-sw bq-tip-cluster-sw" />
        Overflow events
      </div>
      <div className="bq-tip-list">
        {dots.map((dot, index) => {
          const meta = DOT_META[dot.color];
          return (
            <button
              aria-label={`Jump to ${dot.label}`}
              className="bq-tip-li bq-tip-action"
              key={`${dot.t}-${dot.row ?? `l${index}`}-${dot.label}`}
              onClick={() => jumpToDot(dot, onScrub, onScrubRow)}
              type="button"
            >
              <div className="bq-tip-litop">
                <span
                  className="bq-tip-sw"
                  style={{ background: meta.color }}
                />
                <span className="bq-tip-name">{meta.label}</span>
                <span className="bq-tip-lt font-mono">
                  {formatClock(Date.parse(dot.t))}
                </span>
                <span className="bq-tip-lt">{getDotProvenanceLabel(dot)}</span>
              </div>
              <span className="bq-tip-ll">{dot.label}</span>
            </button>
          );
        })}
      </div>
    </PopoverContent>
  );
}

function jumpToDot(
  dot: TimelineEventDot,
  onScrub: ((t: string) => void) | undefined,
  onScrubRow: ((row: number, flash?: boolean) => void) | undefined
): void {
  if (dot.row != null && onScrubRow) {
    onScrubRow(dot.row, true);
    return;
  }
  onScrub?.(dot.t);
}

function getClusterBackground(dots: readonly TimelineEventDot[]): string {
  const colors = Array.from(
    new Set(dots.map((dot) => DOT_META[dot.color].color))
  );
  if (colors.length <= 1) {
    return colors[0] ?? "var(--muted-foreground)";
  }
  return `conic-gradient(${colors.join(", ")}, ${colors[0]})`;
}

function getClusterTooltipHeader(dots: readonly TimelineEventDot[]): {
  label: string;
  color: string;
} {
  const first = dots[0];
  if (first && dots.every((dot) => dot.color === first.color)) {
    return DOT_META[first.color];
  }
  return { color: "var(--foreground)", label: "Timeline events" };
}
