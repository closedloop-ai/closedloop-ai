import {
  ACTIVITY_PHASE,
  type ActivityPhase,
} from "@repo/api/src/types/activity-phase";
import {
  coalesceAdjacentRuns,
  type RelabelableSegment,
  sameRunByProvenance,
} from "./activity-segment-relabel.js";
import { ACTIVE_PHASE_ORDER } from "./activity-taxonomy.js";

export const ACTIVITY_SLIVER_MS = 2000;

type MergeableSegment = RelabelableSegment & {
  subagentId?: string | null;
  workItemRef?: string | null;
};

const MERGEABLE_SLIVER_PHASES: ReadonlySet<ActivityPhase> = new Set([
  ...ACTIVE_PHASE_ORDER,
  ACTIVITY_PHASE.Other,
]);

const ACTIVE_PHASE_SET: ReadonlySet<ActivityPhase> = new Set(
  ACTIVE_PHASE_ORDER
);

function isActive(seg: Pick<RelabelableSegment, "phase">): boolean {
  return seg.phase !== ACTIVITY_PHASE.Idle;
}

function isOwned(seg: MergeableSegment): boolean {
  return (seg.subagentId ?? null) !== null;
}

function isCarriedWindow(seg: MergeableSegment): boolean {
  return seg.evidenceLayers.length === 0 && ACTIVE_PHASE_SET.has(seg.phase);
}

function canAbsorbSliver(
  sliver: MergeableSegment,
  neighbor: MergeableSegment
): boolean {
  return (
    MERGEABLE_SLIVER_PHASES.has(sliver.phase) &&
    !isOwned(sliver) &&
    !isCarriedWindow(sliver) &&
    !isOwned(neighbor) &&
    (sliver.workItemRef ?? null) === (neighbor.workItemRef ?? null)
  );
}

function isSliver(seg: MergeableSegment): boolean {
  return isActive(seg) && seg.endMs - seg.startMs < ACTIVITY_SLIVER_MS;
}

export function mergeSlivers<T extends MergeableSegment>(
  segments: readonly T[]
): T[] {
  const merged: T[] = [];
  let pendingStart: number | null = null;
  for (let i = 0; i < segments.length; i++) {
    let seg = segments[i];
    if (pendingStart !== null) {
      seg = { ...seg, startMs: pendingStart };
      pendingStart = null;
    }
    if (!isSliver(seg)) {
      merged.push(seg);
      continue;
    }
    const prev = merged.at(-1);
    const next = segments[i + 1];
    if (prev && isActive(prev) && canAbsorbSliver(seg, prev)) {
      merged[merged.length - 1] = { ...prev, endMs: seg.endMs };
    } else if (next && isActive(next) && canAbsorbSliver(seg, next)) {
      pendingStart = seg.startMs;
    } else {
      merged.push(seg);
    }
  }
  return coalesceAdjacentRuns(merged, sameRunByProvenance);
}
