"use client";

import { formatCostPrecise } from "@repo/app/shared/lib/format-utils";
import type { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";

export function TimelinePeakBucketFact({
  costUsd,
  describedBy,
  explainsFullSession,
  markValue,
  scale,
}: Readonly<{
  costUsd: number | null;
  describedBy?: string;
  explainsFullSession: boolean;
  markValue?: (formatted: string) => string;
  scale: TimelineScale;
}>) {
  const body = (
    <>
      {timelinePeakBucketLabel(scale)}{" "}
      <b
        aria-describedby={describedBy}
        className="font-semibold text-foreground tabular-nums"
      >
        {costUsd == null ? (
          <GridEmptyValue />
        ) : (
          (markValue ?? identity)(formatCostPrecise(costUsd))
        )}
      </b>
    </>
  );
  if (!explainsFullSession) {
    return <span className="whitespace-nowrap">{body}</span>;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          className={`cursor-default whitespace-nowrap rounded-sm ${CHIP_FOCUS_RING_CLASS}`}
          type="button"
        >
          {body}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs break-words">
        {timelinePeakBucketExplanation(scale)}
      </TooltipContent>
    </Tooltip>
  );
}

export function timelinePeakBucketLabel(scale: TimelineScale): string {
  return `Peak ${scale} bucket`;
}

export function timelinePeakBucketExplanation(scale: TimelineScale): string {
  return `Highest-cost ${scale} interval across the full session. This scale stays fixed while you scroll.`;
}

export type TimelinePeakBucket = Readonly<{
  costUsd: number | null;
  scale: TimelineScale;
}>;

function identity(formatted: string): string {
  return formatted;
}
