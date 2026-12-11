"use client";

import type { BranchAnalytics } from "@repo/api/src/types/branch";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { summaryCardClass } from "@repo/app/shared/components/summary-card-row";
import type { MatchingTotal } from "@repo/app/shared/lib/matching-total";
import { ApprovedBranchesSummaryCards } from "./approved-branches-summary-cards";
import { branchesSessionCost } from "./branches-session-cost-cards";

export function BranchesSummaryCards({
  className,
  cardClassName,
  analytics: data,
  isPending,
  isReloading = false,
  isError,
  wrapBelow = false,
  approvedReservesDeltaSlot,
  githubConnect,
  hiddenCardIds,
  matchingTotal,
}: {
  matchingTotal?: MatchingTotal;
  hiddenCardIds?: ReadonlySet<string>;
  githubConnect?: GitHubConnectTarget;
  className?: string;
  wrapBelow?: boolean;
  cardClassName?: string;
  analytics: BranchAnalytics | undefined;
  isPending: boolean;
  isReloading?: boolean;
  isError: boolean;
  approvedReservesDeltaSlot?: boolean;
}) {
  const resolvedCardClassName = cardClassName ?? summaryCardClass(wrapBelow);

  return (
    <ApprovedBranchesSummaryCards
      cardClassName={resolvedCardClassName}
      className={className}
      githubConnect={githubConnect}
      hiddenCardIds={hiddenCardIds}
      isError={isError}
      isPending={isPending}
      isReloading={isReloading}
      matchingTotal={matchingTotal}
      metrics={data?.canonicalMetrics}
      reservesPendingComparisonSlot={approvedReservesDeltaSlot}
      sessionCost={branchesSessionCost({
        analytics: data,
        isError,
        isPending,
      })}
      wrapBelow={wrapBelow}
    />
  );
}
