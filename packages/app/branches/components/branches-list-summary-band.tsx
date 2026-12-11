"use client";

import type { BranchAnalytics } from "@repo/api/src/types/branch";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { ListReadErrorAlert } from "@repo/app/shared/components/list-read-error-alert";
import { SUMMARY_CARD_SURFACE_BAND_PROPS } from "@repo/app/shared/components/summary-card-row";
import {
  DATE_RANGE_LABELS,
  type DateRange,
} from "@repo/app/shared/lib/format-utils";
import type { MatchingTotal } from "@repo/app/shared/lib/matching-total";
import { Button } from "@repo/design-system/components/ui/button";
import type { ReactNode } from "react";
import type { BranchCohortNoticeModel } from "../lib/branch-cohort-transparency";
import { resolveBranchesSummaryCardVisibility } from "../lib/branches-summary-card-visibility";
import { branchesSummaryReservesDeltaSlot } from "../lib/branches-summary-delta-slot";
import { BranchCohortNotice } from "./branch-cohort-notice";
import { BranchesSummaryCards } from "./branches-summary-cards";
import { GitHubConnectReturnNotice } from "./github-connect-return-notice";
import { useBranchesSummaryAnalytics } from "./use-branches-summary-analytics";

export type BranchesListSummaryBandProps = {
  readonly cohortNotice: BranchCohortNoticeModel;
  readonly dateRange: DateRange;
  readonly githubReturnStatus?: string | null;
  readonly matchingTotal: MatchingTotal;
  readonly onSummaryRetry: () => unknown;
  readonly summaryAnalyticsErrored: boolean;
  readonly summaryCards: BranchAnalytics | undefined;
  readonly summaryCardsErrored: boolean;
  readonly summaryCardsPending: boolean;
  readonly summaryCardsReloading: boolean;
  readonly githubConnect?: GitHubConnectTarget;
  readonly githubConnectOutcome?: ReactNode;
  readonly hiddenSummaryCards?: ReadonlySet<string>;
};

export function BranchesListSummaryBand({
  cohortNotice,
  dateRange,
  githubReturnStatus,
  matchingTotal,
  onSummaryRetry,
  summaryAnalyticsErrored,
  summaryCards,
  summaryCardsErrored,
  summaryCardsPending,
  summaryCardsReloading,
  githubConnect,
  githubConnectOutcome,
  hiddenSummaryCards,
}: BranchesListSummaryBandProps) {
  const cardsHidden =
    resolveBranchesSummaryCardVisibility(hiddenSummaryCards).allHidden;
  useBranchesSummaryAnalytics({
    hasMetrics: summaryCards !== undefined,
    isErrored: summaryCardsErrored,
  });
  return (
    <>
      {cardsHidden ? null : (
        <BranchesSummaryCards
          analytics={summaryCards}
          approvedReservesDeltaSlot={branchesSummaryReservesDeltaSlot(
            dateRange
          )}
          {...SUMMARY_CARD_SURFACE_BAND_PROPS}
          githubConnect={githubConnect}
          hiddenCardIds={hiddenSummaryCards}
          isError={summaryCardsErrored && summaryCards === undefined}
          isPending={summaryCardsPending}
          isReloading={summaryCardsReloading}
          matchingTotal={matchingTotal}
        />
      )}
      {githubConnectOutcome}
      {summaryAnalyticsErrored ? (
        <ListReadErrorAlert
          action={
            <Button
              onClick={onSummaryRetry}
              size="sm"
              type="button"
              variant="outline"
            >
              Retry
            </Button>
          }
          title="Couldn't load the summary metrics."
        />
      ) : null}
      <GitHubConnectReturnNotice status={githubReturnStatus ?? null} />
      <BranchCohortNotice
        model={cohortNotice}
        rangeLabel={DATE_RANGE_LABELS[dateRange]}
      />
    </>
  );
}
