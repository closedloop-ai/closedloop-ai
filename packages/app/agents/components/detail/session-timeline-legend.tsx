"use client";

import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type { DotCell } from "@repo/app/agents/components/detail/session-timeline-dot-cells";
import {
  buildTimelineTokenTypeStacks,
  type TimelineStackSegment,
} from "@repo/app/agents/lib/session-timeline-stacks";
import {
  type DotColor,
  getDotLabel,
  getDotSemantic,
} from "@repo/app/shared/components/session-trace/activity-dot-rendering";
import { SessionTimelineMarkSwatch } from "@repo/app/shared/components/session-trace/timeline-mark-swatch";
import { getTimelineMarkerSemanticSort } from "@repo/app/shared/lib/timeline-marker-semantics";

export function SessionTimelineLegend({
  buckets,
  cells,
  costUnmeasured,
  stacks,
}: Readonly<{
  buckets: readonly ActivityBucket[];
  cells: readonly DotCell[];
  costUnmeasured: boolean;
  stacks: readonly (readonly TimelineStackSegment[])[] | null;
}>) {
  const barEntries = costUnmeasured ? [] : resolveBarEntries(stacks, buckets);
  const dotEntries = resolveDotEntries(cells);

  if (barEntries.length === 0 && dotEntries.length === 0) {
    return null;
  }

  return (
    <div className="mb-1 flex flex-wrap items-center gap-x-8 gap-y-1">
      {barEntries.length === 0 ? null : (
        <LegendGroup
          entries={barEntries}
          label={SESSION_TIMELINE_LEGEND_BARS_LABEL}
        />
      )}
      {dotEntries.length === 0 ? null : (
        <LegendGroup
          entries={dotEntries}
          label={SESSION_TIMELINE_LEGEND_DOTS_LABEL}
        />
      )}
    </div>
  );
}

function resolveDotEntries(cells: readonly DotCell[]): LegendEntry[] {
  return DOT_LANE_COLORS.filter((color) =>
    cells.some((cell) => cell[color].length > 0)
  )
    .sort(
      (left, right) =>
        getTimelineMarkerSemanticSort(getDotSemantic(left)) -
        getTimelineMarkerSemanticSort(getDotSemantic(right))
    )
    .map((color) => ({
      dotColor: color,
      key: getDotSemantic(color),
      label: getDotLabel(color),
    }));
}

type LegendEntry = {
  readonly key: string;
  readonly label: string;
} & (
  | { readonly colorVar: string; readonly dotColor?: never }
  | { readonly colorVar?: never; readonly dotColor: DotColor }
);

function LegendGroup({
  entries,
  label,
}: Readonly<{
  entries: readonly LegendEntry[];
  label: string;
}>) {
  return (
    <dl className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <dt className="whitespace-nowrap text-muted-foreground text-xs">
        {label}
      </dt>
      {entries.map((entry) => (
        <dd
          className="m-0 flex items-center gap-1.5 whitespace-nowrap text-muted-foreground text-xs"
          key={entry.key}
        >
          {entry.dotColor === undefined ? (
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: entry.colorVar }}
            />
          ) : (
            <SessionTimelineMarkSwatch
              className="size-2 shrink-0"
              color={entry.dotColor}
            />
          )}
          {entry.label}
        </dd>
      ))}
    </dl>
  );
}

function resolveBarEntries(
  stacks: readonly (readonly TimelineStackSegment[])[] | null,
  buckets: readonly ActivityBucket[]
): LegendEntry[] {
  return dedupeBarSegments(stacks ?? buildTimelineTokenTypeStacks(buckets));
}

function dedupeBarSegments(
  stacks: readonly (readonly TimelineStackSegment[])[]
): LegendEntry[] {
  const byKey = new Map<string, LegendEntry>();
  for (const column of stacks) {
    for (const segment of column) {
      if (!byKey.has(segment.key)) {
        byKey.set(segment.key, {
          colorVar: segment.colorVar,
          key: segment.key,
          label: segment.label,
        });
      }
    }
  }
  return [...byKey.values()].sort((left, right) =>
    left.label.localeCompare(right.label)
  );
}

export const SESSION_TIMELINE_LEGEND_BARS_LABEL = "Bars";
export const SESSION_TIMELINE_LEGEND_DOTS_LABEL = "Dots";

const DOT_LANE_COLORS: readonly DotColor[] = ["b", "g", "r"];
