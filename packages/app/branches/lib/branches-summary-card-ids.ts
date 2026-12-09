import { BranchMetricId } from "@repo/api/src/types/branch-metrics";
import {
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} from "../../shared/lib/session-cost-labels.ts";

export const CANONICAL_BRANCH_SUMMARY_CARD_IDS = [
  BranchMetricId.ActiveBranches,
  BranchMetricId.MedianPrSize,
  BranchMetricId.TotalLocPushed,
  BranchMetricId.MergeRate,
  BranchMetricId.CanonicalLocPerDollar,
] as const;

export const BRANCHES_HEADLINE_CARD_ID = BranchMetricId.ActiveBranches;

export const BRANCHES_HEADLINE_CARD_LABEL = "Branches";

export function branchesSummaryCardLabel(
  id: BranchesSummaryCardId,
  metricLabel: (id: BranchMetricId) => string
): string {
  if (isBranchesSessionCostCardId(id)) {
    return BRANCHES_SESSION_COST_CARD_LABEL[id];
  }
  return id === BRANCHES_HEADLINE_CARD_ID
    ? BRANCHES_HEADLINE_CARD_LABEL
    : metricLabel(id);
}

/**
 * ISS-14615 and ISS-14621: the shared session cost cards, which carry no
 * Branch metric dictionary entry. They paint right after the matching-total
 * headline, the ISS-14609 card whose strip they share.
 */
export const BranchesSessionCostCardId = {
  Attributed: "attributed-session-cost",
  PerArtifact: "attributed-session-cost-per-artifact",
} as const;
export type BranchesSessionCostCardId =
  (typeof BranchesSessionCostCardId)[keyof typeof BranchesSessionCostCardId];

/** A card the Branches strip can paint, hide and name. */
export type BranchesSummaryCardId = BranchMetricId | BranchesSessionCostCardId;

const BRANCHES_SESSION_COST_CARD_LABEL: Record<
  BranchesSessionCostCardId,
  string
> = {
  [BranchesSessionCostCardId.Attributed]: ATTRIBUTED_SESSION_COST_LABEL,
  [BranchesSessionCostCardId.PerArtifact]:
    ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
};

export function isBranchesSessionCostCardId(
  id: string
): id is BranchesSessionCostCardId {
  return Object.hasOwn(BRANCHES_SESSION_COST_CARD_LABEL, id);
}

/**
 * The strip's full paint order: the headline, the two session cost cards,
 * then the canonical metric cards. The desktop loading fallback and the card
 * menu read this, so neither can name a different row than the strip paints.
 */
export const BRANCHES_SUMMARY_CARD_ORDER: readonly BranchesSummaryCardId[] = [
  BRANCHES_HEADLINE_CARD_ID,
  BranchesSessionCostCardId.Attributed,
  BranchesSessionCostCardId.PerArtifact,
  ...CANONICAL_BRANCH_SUMMARY_CARD_IDS.filter(
    (id) => id !== BRANCHES_HEADLINE_CARD_ID
  ),
];
