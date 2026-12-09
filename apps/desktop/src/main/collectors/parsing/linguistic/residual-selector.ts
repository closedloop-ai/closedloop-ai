import {
  ACTIVITY_PHASE,
  type ActivityPhase,
} from "@repo/api/src/types/activity-phase";
import {
  confidenceBucketFor,
  isConfident,
} from "../../../telemetry/attribution-metrics.js";

export type ResidualCandidate = {
  phase: ActivityPhase;
  confidence: number;
};

export function isResidualSegment(segment: ResidualCandidate): boolean {
  if (segment.phase === ACTIVITY_PHASE.Idle) {
    return false;
  }
  if (segment.phase === ACTIVITY_PHASE.Other) {
    return true;
  }
  return !isConfident(confidenceBucketFor(segment.confidence));
}

export function selectResidualSegments<T extends ResidualCandidate>(
  segments: readonly T[]
): T[] {
  return segments.filter((segment) => isResidualSegment(segment));
}
