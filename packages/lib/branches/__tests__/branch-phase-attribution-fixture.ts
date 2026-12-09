import type {
  BranchPhaseAttributionResult,
  BranchVisibleLifecyclePhase,
} from "@repo/api/src/types/branch-phase-attribution";

type PhaseAttributionSegment = BranchPhaseAttributionResult["segments"][number];

export function rollupTotalUsd(
  attribution: BranchPhaseAttributionResult
): number {
  return attribution.rollups.reduce(
    (total, rollup) => total + rollup.estimatedCostUsd,
    0
  );
}

export function phaseAttributionSegment(input: {
  sessionId: string;
  phase: BranchVisibleLifecyclePhase;
  startMs: number;
  endMs: number;
  estimatedCostUsd: number;
  qualifyingBranchCount?: number;
}): PhaseAttributionSegment {
  const divisor = input.qualifyingBranchCount ?? 1;
  return {
    sessionId: input.sessionId,
    sequence: 0,
    phase: input.phase,
    startMs: input.startMs,
    endMs: input.endMs,
    estimatedCostUsd: input.estimatedCostUsd,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    evidenceIds: [],
    qualifyingBranchCount: divisor,
    costEvents: [
      {
        sourceEventId: `${input.sessionId}-${input.phase}-${input.startMs}`,
        occurredAtMs: input.startMs,
        costUsd: input.estimatedCostUsd * divisor,
      },
    ],
  };
}

export function unreconciledPhaseAttributionSegment(
  input: Parameters<typeof phaseAttributionSegment>[0]
): PhaseAttributionSegment {
  const { costEvents: _dropped, ...rest } = phaseAttributionSegment(input);
  return rest;
}

export function divisorlessPhaseAttributionSegment(
  input: Parameters<typeof phaseAttributionSegment>[0]
): PhaseAttributionSegment {
  const { qualifyingBranchCount: _dropped, ...rest } =
    phaseAttributionSegment(input);
  return rest;
}
