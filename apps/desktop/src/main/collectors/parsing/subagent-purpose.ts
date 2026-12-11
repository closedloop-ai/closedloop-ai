import {
  ACTIVITY_PHASE,
  type ActivityPhase,
} from "@repo/api/src/types/activity-phase";
import { categoryMixForToolUses } from "../evidence/build-session-evidence.js";
import { EvidenceLayer } from "../evidence/evidence-model.js";
import type {
  Harness,
  NormalizedSession,
  NormalizedSubagent,
} from "../types.js";
import { scoreWindow } from "./activity-scoring.js";
import {
  coalesceAdjacentRuns,
  containingSpan,
  interiorCuts,
  type RelabelableSegment,
  sameRunByProvenance,
  sortedUniqueMs,
  splitAtCuts,
} from "./activity-segment-relabel.js";
import { CARRIED_CONFIDENCE } from "./phase-carry.js";

const DECLARED_PRIOR_PHASES: ReadonlySet<ActivityPhase> = new Set([
  ACTIVITY_PHASE.Review,
  ACTIVITY_PHASE.Rework,
]);

type DeclaredPrior = {
  phase: ActivityPhase;
  confidence: number;
};

type SubagentPurpose = {
  phase: ActivityPhase;
  confidence: number;
  layers: EvidenceLayer[];
};

type SubagentSpan = {
  startMs: number;
  endMs: number;
  subagentId: string;
  phase: ActivityPhase;
  confidence: number;
  layers: EvidenceLayer[];
};

type TurnClaim = { subagentId: string; purpose: SubagentPurpose };

type SubagentRelabelable = RelabelableSegment & { subagentId?: string | null };

export function classifySubagentPurpose(
  subagent: NormalizedSubagent,
  harness: Harness,
  declaredPrior: DeclaredPrior | null = null
): SubagentPurpose {
  const mix = categoryMixForToolUses(subagent.toolUses ?? [], harness);
  const { phase, confidence, layers } = scoreWindow(mix);
  if (declaredPrior === null || contradictsPrior(phase, declaredPrior.phase)) {
    return { phase, confidence, layers };
  }
  return {
    phase: declaredPrior.phase,
    confidence: Math.min(declaredPrior.confidence, CARRIED_CONFIDENCE),
    layers: [EvidenceLayer.Declared],
  };
}

function contradictsPrior(
  ownPhase: ActivityPhase,
  prior: ActivityPhase
): boolean {
  return (
    prior === ACTIVITY_PHASE.Review && ownPhase === ACTIVITY_PHASE.Implement
  );
}

function subagentTurnMs(subagent: NormalizedSubagent): number[] {
  return sortedUniqueMs(subagent.tokenSeries ?? []);
}

function parentTurnMs(session: NormalizedSession): number[] {
  return sortedUniqueMs(session.tokenSeries ?? []);
}

function buildClaimMap(
  subagents: readonly NormalizedSubagent[],
  harness: Harness,
  declaredPriorAt: (atMs: number) => DeclaredPrior | null
): Map<number, TurnClaim> {
  const ordered = [...subagents].sort((a, b) => {
    if (a.id < b.id) {
      return -1;
    }
    return a.id > b.id ? 1 : 0;
  });
  const claim = new Map<number, TurnClaim>();
  for (const subagent of ordered) {
    const turns = subagentTurnMs(subagent);
    const prior = turns.length === 0 ? null : declaredPriorAt(turns[0]);
    const purpose = classifySubagentPurpose(subagent, harness, prior);
    if (purpose.phase === ACTIVITY_PHASE.Other) {
      continue;
    }
    for (const ms of turns) {
      if (!claim.has(ms)) {
        claim.set(ms, { subagentId: subagent.id, purpose });
      }
    }
  }
  return claim;
}

function spansFromClaims(
  session: NormalizedSession,
  claim: Map<number, TurnClaim>
): SubagentSpan[] {
  const entries = parentTurnMs(session).map((ms) => ({
    ms,
    claim: claim.get(ms) ?? null,
  }));
  const spans: SubagentSpan[] = [];
  let i = 0;
  while (i < entries.length) {
    const head = entries[i];
    if (!head.claim) {
      i++;
      continue;
    }
    const { subagentId, purpose } = head.claim;
    let j = i + 1;
    while (
      j < entries.length &&
      entries[j].claim?.purpose.phase === purpose.phase
    ) {
      j++;
    }
    const endMs = j < entries.length ? entries[j].ms : entries[j - 1].ms + 1;
    spans.push({
      startMs: head.ms,
      endMs,
      subagentId,
      phase: purpose.phase,
      confidence: purpose.confidence,
      layers: purpose.layers,
    });
    i = j;
  }
  return spans;
}

export function computeSubagentSpans(
  session: NormalizedSession,
  harness: Harness,
  declaredPriorAt: (atMs: number) => DeclaredPrior | null = () => null
): SubagentSpan[] {
  const claim = buildClaimMap(
    session.subagents ?? [],
    harness,
    declaredPriorAt
  );
  if (claim.size === 0) {
    return [];
  }
  return spansFromClaims(session, claim);
}

export function applySubagentPurposeAttribution<T extends SubagentRelabelable>(
  segments: readonly T[],
  session: NormalizedSession,
  harness: Harness
): T[] {
  const spans = computeSubagentSpans(
    session,
    harness,
    declaredPriorLookup(segments)
  );
  if (spans.length === 0) {
    return [...segments];
  }
  const relabelled: T[] = [];
  for (const seg of segments) {
    if (seg.phase === ACTIVITY_PHASE.Idle) {
      relabelled.push(seg);
      continue;
    }
    for (const piece of splitAtCuts(seg, interiorCuts(seg, spans))) {
      const span = containingSpan(piece, spans);
      relabelled.push(
        span
          ? {
              ...piece,
              phase: span.phase,
              confidence: span.confidence,
              evidenceLayers: [...span.layers],
              subagentId: span.subagentId,
            }
          : piece
      );
    }
  }
  return coalesceAdjacentRuns(relabelled, sameRunByProvenance);
}

function declaredPriorLookup<T extends SubagentRelabelable>(
  segments: readonly T[]
): (atMs: number) => DeclaredPrior | null {
  const declared = segments.filter((seg) =>
    DECLARED_PRIOR_PHASES.has(seg.phase)
  );
  if (declared.length === 0) {
    return () => null;
  }
  return (atMs: number) => {
    for (const seg of declared) {
      if (atMs >= seg.startMs && atMs < seg.endMs) {
        return { phase: seg.phase, confidence: seg.confidence };
      }
    }
    return null;
  };
}
