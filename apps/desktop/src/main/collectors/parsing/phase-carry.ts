import {
  ACTIVITY_PHASE,
  type ActivityPhase,
} from "@repo/api/src/types/activity-phase";
import { EvidenceLayer } from "../evidence/evidence-model.js";
import {
  coalesceAdjacentRuns,
  type RelabelableSegment,
  sameRunByLabel,
  splitAtCuts,
} from "./activity-segment-relabel.js";

export const REVIEW_REQUEST_CONFIDENCE = 0.9;

export const CARRIED_CONFIDENCE = 0.5;

const AMBIENT_PHASES: ReadonlySet<ActivityPhase> = new Set([
  ACTIVITY_PHASE.Explore,
  ACTIVITY_PHASE.Other,
]);

type PhaseState = {
  phase: ActivityPhase;
  confidence: number;
};

function coversReviewRequest(
  seg: RelabelableSegment,
  reviewRequestMs: readonly number[]
): boolean {
  return reviewRequestMs.some((t) => t >= seg.startMs && t < seg.endMs);
}

function splitAtReviewRequests<T extends RelabelableSegment>(
  segments: readonly T[],
  reviewRequestMs: readonly number[]
): T[] {
  const out: T[] = [];
  for (const seg of segments) {
    if (seg.phase === ACTIVITY_PHASE.Idle) {
      out.push(seg);
      continue;
    }
    const cuts = reviewRequestMs.filter(
      (t) => t > seg.startMs && t < seg.endMs
    );
    for (const piece of splitAtCuts(seg, cuts)) {
      out.push(piece);
    }
  }
  return out;
}

function snapReviewRequestsOutOfIdle(
  segments: readonly RelabelableSegment[],
  reviewRequestMs: readonly number[]
): number[] {
  const idleSpans = segments.filter((s) => s.phase === ACTIVITY_PHASE.Idle);
  const snapped = reviewRequestMs.map((t) => {
    const idle = idleSpans.find((s) => t >= s.startMs && t < s.endMs);
    return idle ? idle.endMs : t;
  });
  return [...new Set(snapped)].sort((a, b) => a - b);
}

export function applyStatefulPhaseCarry<T extends RelabelableSegment>(
  segments: readonly T[],
  reviewRequestMs: readonly number[]
): T[] {
  const effectiveReviewRequestMs = snapReviewRequestsOutOfIdle(
    segments,
    reviewRequestMs
  );
  const pieces = splitAtReviewRequests(segments, effectiveReviewRequestMs);
  const result: T[] = [];
  let current: PhaseState | null = null;
  for (const seg of pieces) {
    if (seg.phase === ACTIVITY_PHASE.Idle) {
      current = null;
      result.push(seg);
      continue;
    }
    if (coversReviewRequest(seg, effectiveReviewRequestMs)) {
      result.push({
        ...seg,
        phase: ACTIVITY_PHASE.Review,
        confidence: REVIEW_REQUEST_CONFIDENCE,
        evidenceLayers: [EvidenceLayer.Declared, EvidenceLayer.Structural],
      });
      current = {
        phase: ACTIVITY_PHASE.Review,
        confidence: REVIEW_REQUEST_CONFIDENCE,
      };
      continue;
    }
    if (!AMBIENT_PHASES.has(seg.phase)) {
      current = { phase: seg.phase, confidence: seg.confidence };
      result.push(seg);
      continue;
    }
    if (current === null) {
      result.push(seg);
    } else {
      result.push({
        ...seg,
        phase: current.phase,
        confidence: Math.min(current.confidence, CARRIED_CONFIDENCE),
        evidenceLayers: [],
      });
    }
  }
  return coalesceAdjacentRuns(result, sameRunByLabel);
}
