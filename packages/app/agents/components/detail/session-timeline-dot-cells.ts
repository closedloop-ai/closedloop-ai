import { clamp } from "@repo/api/src/utils/math";
import {
  type DotColor,
  getMarkerDotColor,
} from "@repo/app/shared/components/session-trace/activity-dot-rendering";
import type { ActivityMarker } from "@repo/app/shared/components/session-trace/timeline-axis";
import type { TimelineDotEvent } from "./session-timeline-strip-parts";

export function buildDotCells(
  markers: readonly ActivityMarker[],
  limitDotEvents: readonly ActivityMarker[],
  bucketCount: number
): DotCell[] {
  if (bucketCount === 0) {
    return [];
  }
  const laned = Array.from({ length: bucketCount }, createMarkerCell);
  for (const { color, marker } of collectLaneMarkers(markers, limitDotEvents)) {
    laned[getBucketIndexFromPercent(marker.x, bucketCount)][color].push(marker);
  }
  return laned.map(buildDotCell);
}

function collectLaneMarkers(
  markers: readonly ActivityMarker[],
  limitDotEvents: readonly ActivityMarker[]
): LanedMarker[] {
  const laned: LanedMarker[] = [];
  for (const marker of markers) {
    const color = getMarkerDotColor(marker.kind);
    if (color) {
      laned.push({ color, marker });
    }
  }
  for (const marker of limitDotEvents) {
    laned.push({ color: "r", marker });
  }
  return laned;
}

function buildDotCell(cell: MarkerCell): DotCell {
  return { b: orderLane(cell.b), g: orderLane(cell.g), r: orderLane(cell.r) };
}

function orderLane(lane: readonly ActivityMarker[]): TimelineDotEvent[] {
  const keys = resolveLaneSortKeys(lane);
  return lane
    .map((marker, index) => ({ key: keys[index], marker }))
    .sort((left, right) => left.key - right.key)
    .map(({ marker }) => ({
      kind: marker.kind,
      label: marker.label,
      t: marker.t,
      tl: marker.tl,
    }));
}

function resolveLaneSortKeys(lane: readonly ActivityMarker[]): number[] {
  const instants: number[] = [];
  for (const marker of lane) {
    if (marker.atMs === undefined || !Number.isFinite(marker.atMs)) {
      return lane.map((fallback) => fallback.x);
    }
    instants.push(marker.atMs);
  }
  return instants;
}

function getBucketIndexFromPercent(
  percent: number,
  bucketCount: number
): number {
  if (bucketCount <= 1) {
    return 0;
  }
  return clamp(Math.floor((percent / 100) * bucketCount), 0, bucketCount - 1);
}

function createMarkerCell(): MarkerCell {
  return { b: [], g: [], r: [] };
}

export type DotCell = Record<DotColor, TimelineDotEvent[]>;

type MarkerCell = Record<DotColor, ActivityMarker[]>;

type LanedMarker = { color: DotColor; marker: ActivityMarker };
