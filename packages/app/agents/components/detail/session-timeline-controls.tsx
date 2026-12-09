"use client";

import {
  TIMELINE_STACK_GROUPINGS,
  type TimelineStackGrouping,
} from "@repo/app/agents/lib/session-timeline-stacks";
import { TimelineGroupByControl } from "@repo/app/shared/components/timeline-group-by-control";
import {
  TimelinePositionScrubber,
  TimelineScaleControl,
} from "@repo/app/shared/components/timeline-scale-control";
import type { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import { TIMELINE_SCALE_OPTIONS } from "@repo/app/shared/lib/timeline-scale";

const INTERPOLATED_SCALE_NOTE_ID = "session-timeline-interpolated-note";

export const TIMELINE_INTERPOLATED_SCALE_NOTE =
  "Interpolated — finer than the recorded bins";

export function SessionTimelineControls({
  grouping,
  onGroupingChange,
  onScaleChange,
  scale,
  subColumnSource,
}: Readonly<{
  grouping: TimelineStackGrouping;
  onGroupingChange: (grouping: TimelineStackGrouping) => void;
  onScaleChange: (scale: TimelineScale) => void;
  scale: TimelineScale;
  subColumnSource: boolean;
}>) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <TimelineScaleControl
        ariaDescribedBy={
          subColumnSource ? INTERPOLATED_SCALE_NOTE_ID : undefined
        }
        itemClassName="px-2.5 data-[variant=outline]:h-[26px]"
        onValueChange={onScaleChange}
        options={TIMELINE_SCALE_OPTIONS}
        title="Timeline scale"
        value={scale}
      />
      {subColumnSource ? (
        <span
          className="text-muted-foreground text-xs"
          id={INTERPOLATED_SCALE_NOTE_ID}
        >
          {TIMELINE_INTERPOLATED_SCALE_NOTE}
        </span>
      ) : null}
      <TimelineGroupByControl
        onValueChange={onGroupingChange}
        options={TIMELINE_STACK_GROUPINGS}
        title="Group stacked bars by"
        value={grouping}
      />
    </div>
  );
}

export function SessionTimelineScrubber({
  onPositionChange,
  position,
  totalColumns,
}: Readonly<{
  onPositionChange: (column: number) => void;
  position: number;
  totalColumns: number;
}>) {
  return (
    <TimelinePositionScrubber
      leadingLabel="Session"
      onPositionChange={onPositionChange}
      position={position}
      title="Session time position"
      totalColumns={totalColumns}
    />
  );
}
