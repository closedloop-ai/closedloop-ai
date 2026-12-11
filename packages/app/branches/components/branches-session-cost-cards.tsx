"use client";

import type { BranchAnalytics } from "@repo/api/src/types/branch";
import { SessionCostCard } from "@repo/app/shared/components/session-cost-card";
import type { SummaryMetricsLoadingCard } from "@repo/app/shared/components/summary-metrics-loading-row";
import type { MatchingTotal } from "@repo/app/shared/lib/matching-total";
import {
  resolveSessionCostAggregate,
  type SessionCost,
  sessionCostPerArtifact,
} from "@repo/app/shared/lib/session-cost";
import {
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} from "@repo/app/shared/lib/session-cost-labels";
import { BranchesSessionCostCardId } from "../lib/branches-summary-card-ids";
import { isBranchesSummaryCardVisible } from "../lib/branches-summary-card-visibility";
import { BRANCH_METRIC_UNAVAILABLE_DETAIL } from "./approved-branch-metric-card";

/**
 * ISS-14615 and ISS-14621 on the Branches strip: the shared Attributed session
 * cost card, then the same cost over the headline's matching total. Shipped on
 * web and Desktop alike (Marisol Ashgrove, 2026-11-29); a Desktop reading its
 * local projection, which holds no cloud ledger, receives no aggregate and
 * renders the shared unavailable state.
 */
export function BranchesSessionCostCards({
  cardClassName,
  hiddenCardIds,
  isError,
  matchingTotal,
  sessionCost,
}: {
  cardClassName: string;
  hiddenCardIds: ReadonlySet<string> | undefined;
  /** The analytics read failed: caption as the strip's other failed cards. */
  isError: boolean;
  matchingTotal: MatchingTotal;
  sessionCost: SessionCost;
}) {
  const detail = isError ? BRANCH_METRIC_UNAVAILABLE_DETAIL : undefined;
  return (
    <>
      {isBranchesSummaryCardVisible(
        BranchesSessionCostCardId.Attributed,
        hiddenCardIds
      ) ? (
        <SessionCostCard
          className={cardClassName}
          detail={detail}
          label={ATTRIBUTED_SESSION_COST_LABEL}
          sessionCost={sessionCost}
        />
      ) : null}
      {isBranchesSummaryCardVisible(
        BranchesSessionCostCardId.PerArtifact,
        hiddenCardIds
      ) ? (
        <SessionCostCard
          className={cardClassName}
          detail={detail}
          label={ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL}
          sessionCost={sessionCostPerArtifact(sessionCost, matchingTotal)}
        />
      ) : null}
    </>
  );
}

/** The two cards' loading shells, for the strip's honest-loading row. */
export function branchesSessionCostLoadingCards(
  hiddenCardIds: ReadonlySet<string> | undefined
): SummaryMetricsLoadingCard[] {
  return BRANCHES_SESSION_COST_LOADING_CARDS.filter((card) =>
    isBranchesSummaryCardVisible(card.key, hiddenCardIds)
  );
}

/** The Branches analytics read's attributed cost, as the shared contract. */
export function branchesSessionCost({
  analytics,
  isError,
  isPending,
}: {
  analytics: BranchAnalytics | undefined;
  isError: boolean;
  isPending: boolean;
}): SessionCost {
  return resolveSessionCostAggregate({
    aggregate: analytics?.attributedSessionCost,
    failed: isError,
    pending: isPending,
  });
}

const BRANCHES_SESSION_COST_LOADING_CARDS = [
  {
    key: BranchesSessionCostCardId.Attributed,
    label: ATTRIBUTED_SESSION_COST_LABEL,
  },
  {
    key: BranchesSessionCostCardId.PerArtifact,
    label: ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
  },
] as const;

export const BRANCHES_SESSION_COST_CARD_COUNT =
  BRANCHES_SESSION_COST_LOADING_CARDS.length;
