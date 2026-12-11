export const BranchVisibleLifecyclePhase = {
  Build: "build",
  Review: "review",
  Rework: "rework",
} as const;
export type BranchVisibleLifecyclePhase =
  (typeof BranchVisibleLifecyclePhase)[keyof typeof BranchVisibleLifecyclePhase];

export const BranchPhaseAttributionCompleteness = {
  Complete: "complete",
  Partial: "partial",
  Unavailable: "unavailable",
} as const;
export type BranchPhaseAttributionCompleteness =
  (typeof BranchPhaseAttributionCompleteness)[keyof typeof BranchPhaseAttributionCompleteness];

export const BranchPhaseAttributionCompletenessReason = {
  MalformedEvidence: "malformed_evidence",
  CoverageCapped: "coverage_capped",
  AmbiguousEvidence: "ambiguous_evidence",
  LifecycleIncomplete: "lifecycle_incomplete",
  PricingIncomplete: "pricing_incomplete",
  MissingActivitySegments: "missing_activity_segments",
  MissingBranchDivisor: "missing_branch_divisor",
  CohortIncomplete: "cohort_incomplete",
} as const;
export type BranchPhaseAttributionCompletenessReason =
  (typeof BranchPhaseAttributionCompletenessReason)[keyof typeof BranchPhaseAttributionCompletenessReason];

export type BranchPhaseAttributionSegment = {
  sessionId: string;
  sequence: number;
  phase: BranchVisibleLifecyclePhase;
  startMs: number;
  endMs: number;
  estimatedCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  evidenceIds: readonly string[];
  qualifyingBranchCount?: number;
  costEvents?: readonly {
    sourceEventId: string;
    occurredAtMs: number;
    costUsd: number;
  }[];
};

export type BranchPhaseAttributionRollup = {
  phase: BranchVisibleLifecyclePhase;
  estimatedCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  durationMs: number;
  sessionCount: number;
};

export type BranchPhaseAttributionCoverage =
  | {
      completeness: typeof BranchPhaseAttributionCompleteness.Complete;
      subtotalUsd: number;
    }
  | {
      completeness: typeof BranchPhaseAttributionCompleteness.Partial;
      reason: BranchPhaseAttributionCompletenessReason;
      subtotalUsd: number;
    }
  | {
      completeness: typeof BranchPhaseAttributionCompleteness.Unavailable;
      reason: BranchPhaseAttributionCompletenessReason;
    };

export type BranchPhaseAttributionResult = {
  segments: readonly BranchPhaseAttributionSegment[];
  rollups: readonly BranchPhaseAttributionRollup[];
  coverage: BranchPhaseAttributionCoverage;
};
