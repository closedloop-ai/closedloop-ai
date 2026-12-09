import type { BranchCommit } from "@repo/api/src/types/branch";
import type { BranchAssociatedPullRequest } from "@repo/api/src/types/branch-associated-pull-request";
import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import {
  resolveTimelineColumnIndex,
  type TimelineScale as TimelineScaleType,
  timelineColumnStartMs,
} from "@repo/app/shared/lib/timeline-column-clock";
import {
  fractionOf,
  type TimeRange,
} from "../../lib/sessions-timeline/timeline-range";

export type TimelineEventColor = "blue" | "green" | "red";

export type TimelineEventDot = {
  filterToActiveHour: boolean;
  row: number | null;
  source: "lifecycle" | "trace";
  t: string;
  color: TimelineEventColor;
  label: string;
};

export function columnAlignedRangeForDots(
  dots: readonly TimelineEventDot[],
  activeColumnSet: ReadonlySet<string> | null,
  grid: TimelineColumnGrid | undefined
): TimeRange | null {
  if (!grid) {
    return null;
  }
  const columns = dots.flatMap((dot) => {
    if (!isDotInActiveColumn(dot, activeColumnSet, grid)) {
      return [];
    }
    const ms = Date.parse(dot.t);
    return Number.isNaN(ms) ? [] : [columnIndexOf(ms, grid)];
  });
  if (columns.length === 0) {
    return null;
  }
  const startMs = columnStartMs(Math.min(...columns), grid);
  const endMs = columnStartMs(Math.max(...columns) + 1, grid);
  return { endMs, spanMs: Math.max(1, endMs - startMs), startMs };
}

export function isDotInActiveColumn(
  dot: TimelineEventDot,
  activeColumnSet: ReadonlySet<string> | null,
  grid: TimelineColumnGrid | undefined
): boolean {
  if (!(dot.filterToActiveHour && activeColumnSet && grid)) {
    return true;
  }
  const ms = Date.parse(dot.t);
  if (Number.isNaN(ms)) {
    return false;
  }
  return activeColumnSet.has(
    new Date(columnStartMs(columnIndexOf(ms, grid), grid)).toISOString()
  );
}

export function markerLeftPct({
  alignToColumn,
  axis,
  grid,
  timeMs,
}: {
  alignToColumn: boolean;
  axis: TimeRange;
  grid: TimelineColumnGrid | undefined;
  timeMs: number;
}): number {
  const positionedMs =
    alignToColumn && grid ? columnMidpointMs(timeMs, grid) : timeMs;
  return (
    fractionOf(
      axis,
      Math.min(axis.endMs, Math.max(axis.startMs, positionedMs))
    ) * 100
  );
}

export function deriveTraceEventDots(
  items: readonly MergedTraceItem[]
): TimelineEventDot[] {
  const dots: TimelineEventDot[] = [];
  items.forEach((item, row) => {
    if (item.type !== "event") {
      return;
    }
    const color = resolveTraceEventColor(item.dot);
    dots.push({
      color,
      filterToActiveHour: true,
      label: item.text,
      row,
      source: "trace",
      t: item.t,
    });
  });
  return dots;
}

function resolveTraceEventColor(dot: "g" | "b" | "r"): TimelineEventColor {
  const colorByDot = {
    b: "blue",
    g: "green",
    r: "red",
  } as const satisfies Record<typeof dot, TimelineEventColor>;
  return colorByDot[dot];
}

export function deriveTimelineLifecycleDots(input: {
  mergedAt: string | null;
  prNumber: number | null;
  openedAt: string | null;
  commits: readonly BranchCommit[];
  pullRequests: readonly BranchAssociatedPullRequest[];
}): TimelineEventDot[] {
  const dots: TimelineEventDot[] = [];
  for (const commit of input.commits) {
    if (!isValidInstant(commit.committedAt)) {
      continue;
    }
    dots.push({
      color: "green",
      filterToActiveHour: false,
      label: commit.message || commit.sha.slice(0, 7),
      row: null,
      source: "lifecycle",
      t: commit.committedAt,
    });
  }
  for (const pullRequest of input.pullRequests) {
    appendPullRequestLifecycleDots(dots, pullRequest);
  }
  if (input.pullRequests.length > 0) {
    return dots;
  }
  const suffix = input.prNumber == null ? "" : ` #${input.prNumber}`;
  if (isValidInstant(input.openedAt)) {
    dots.push({
      color: "green",
      filterToActiveHour: false,
      label: `Opened${suffix}`,
      row: null,
      source: "lifecycle",
      t: input.openedAt,
    });
  }
  if (isValidInstant(input.mergedAt)) {
    dots.push({
      color: "green",
      filterToActiveHour: false,
      label: `Merged${suffix}`,
      row: null,
      source: "lifecycle",
      t: input.mergedAt,
    });
  }
  return dots;
}

function appendPullRequestLifecycleDots(
  dots: TimelineEventDot[],
  pullRequest: BranchAssociatedPullRequest
): void {
  const suffix = ` #${pullRequest.number}`;
  if (isValidInstant(pullRequest.openedAt)) {
    dots.push({
      color: "green",
      filterToActiveHour: false,
      label: `Opened${suffix}`,
      row: null,
      source: "lifecycle",
      t: pullRequest.openedAt,
    });
  }
  if (isValidInstant(pullRequest.mergedAt)) {
    dots.push({
      color: "green",
      filterToActiveHour: false,
      label: `Merged${suffix}`,
      row: null,
      source: "lifecycle",
      t: pullRequest.mergedAt,
    });
    return;
  }
  if (isValidInstant(pullRequest.closedAt)) {
    dots.push({
      color: "green",
      filterToActiveHour: false,
      label: `Closed${suffix}`,
      row: null,
      source: "lifecycle",
      t: pullRequest.closedAt,
    });
  }
}

function isValidInstant(value: string | null): value is string {
  return value != null && !Number.isNaN(Date.parse(value));
}

type TimelineColumnGrid = { originMs: number; scale: TimelineScaleType };

export function columnIndexOf(
  instantMs: number,
  grid: TimelineColumnGrid
): number {
  return resolveTimelineColumnIndex({
    instantMs,
    originMs: grid.originMs,
    scale: grid.scale,
  });
}

export function columnStartMs(
  columnIndex: number,
  grid: TimelineColumnGrid
): number {
  return timelineColumnStartMs({
    columnIndex,
    originMs: grid.originMs,
    scale: grid.scale,
  });
}

function columnMidpointMs(instantMs: number, grid: TimelineColumnGrid): number {
  const column = columnIndexOf(instantMs, grid);
  const startMs = columnStartMs(column, grid);
  return startMs + (columnStartMs(column + 1, grid) - startMs) / 2;
}

export function getEventDotKey(
  dot: TimelineEventDot,
  sourceOrder: number
): string {
  return `${dot.color}-${dot.row ?? `l${sourceOrder}`}-${dot.t}-${dot.label}`;
}

export function getEventDotStableOrderKey(
  dot: TimelineEventDot,
  sourceOrder: number
): string {
  return `${dot.source}:${dot.row ?? Number.MAX_SAFE_INTEGER}:${dot.label}:${sourceOrder}`;
}

export function getDotProvenanceLabel(dot: TimelineEventDot): string {
  return dot.row == null ? "Lifecycle event" : `Trace row ${dot.row + 1}`;
}
