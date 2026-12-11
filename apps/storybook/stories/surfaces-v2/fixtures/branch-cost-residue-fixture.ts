import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { resolveAttributedBranchCost } from "@repo/api/src/types/branch-cost";
import {
  BranchPhaseAttributionCompleteness,
  type BranchPhaseAttributionResult,
  BranchVisibleLifecyclePhase,
} from "@repo/api/src/types/branch-phase-attribution";
import { phaseAttributionSegment } from "@repo/lib/branches/__tests__/branch-phase-attribution-fixture";
import { calculateBranchDetailMetrics } from "@repo/lib/branches/branch-detail-outcomes";
import { branchDetailFixture } from "./branch-detail-fixtures";

const RESIDUE_ATTRIBUTED_COST_USD = 174.04;
const RESIDUE_ROLLUP_COST_USD = 8;

export function costAttributionResidueDetail(): BranchPageDetail {
  const phaseAttribution: BranchPhaseAttributionResult = {
    segments: [
      phaseAttributionSegment({
        sessionId: "s1",
        phase: BranchVisibleLifecyclePhase.Build,
        startMs: 0,
        endMs: 1,
        estimatedCostUsd: RESIDUE_ROLLUP_COST_USD,
      }),
    ],
    rollups: Object.values(BranchVisibleLifecyclePhase).map((phase) => ({
      phase,
      estimatedCostUsd:
        phase === BranchVisibleLifecyclePhase.Build
          ? RESIDUE_ROLLUP_COST_USD
          : 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      durationMs: 30 * 60 * 1000,
      sessionCount: 1,
    })),
    coverage: {
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: RESIDUE_ROLLUP_COST_USD,
    },
  };
  const detail: BranchPageDetail = {
    ...branchDetailFixture,
    estimatedCostUsd: RESIDUE_ATTRIBUTED_COST_USD,
    attributedCostUsd: RESIDUE_ATTRIBUTED_COST_USD,
    sessions: branchDetailFixture.sessions.map((session) => ({
      ...session,
      estimatedCostUsd: RESIDUE_ATTRIBUTED_COST_USD,
      evenSplitCostUsd: RESIDUE_ATTRIBUTED_COST_USD,
      branchCount: 1,
    })),
    phaseAttribution,
  };
  return {
    ...detail,
    canonicalMetrics: calculateBranchDetailMetrics({
      attributedCostUsd: resolveAttributedBranchCost(detail),
      phaseAttribution,
      selectedCycle: null,
      selectedPrAdditions: detail.additions,
      selectedPrDeletions: detail.deletions,
      selectedPrLocComplete: true,
    }),
  };
}
