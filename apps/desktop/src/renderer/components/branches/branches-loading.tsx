import { Skeleton } from "@closedloop-ai/design-system/components/ui/skeleton";
import { BRANCH_METRIC_DICTIONARY } from "@repo/api/src/types/branch-metrics";
import { BRANCHES_LIST_LOADING_COPY } from "@repo/app/branches/lib/branches-list-loading-labels";
import {
  BRANCHES_SUMMARY_CARD_ORDER,
  type BranchesSummaryCardId,
  branchesSummaryCardLabel,
} from "@repo/app/branches/lib/branches-summary-card-ids";
import { renderListLoadingBody } from "@repo/app/shared/components/list-loading-body";
import { summaryCardClass } from "@repo/app/shared/components/summary-card-row";
import { SummaryMetricsLoadingRow } from "@repo/app/shared/components/summary-metrics-loading-row";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";

export function BranchesLoading() {
  const { announcement, summary, body } = sharedTreatment(
    BRANCHES_SUMMARY_CARD_ORDER
  );
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="branches-loading-skeleton"
      {...announcement}
    >
      {}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-4 py-3">
        <Skeleton className="h-8 w-40 rounded-md" />
        <Skeleton className="h-8 w-28 rounded-md" />
        <Skeleton className="ml-auto h-8 w-24 rounded-md" />
      </div>

      {}
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="sticky left-0 flex flex-col gap-3 px-4 pt-4 pb-3">
          {summary}
        </div>
        {body}
      </div>
    </div>
  );
}

function sharedTreatment(cardIds: readonly BranchesSummaryCardId[]) {
  return {
    announcement: {} as const,
    summary: (
      <SummaryMetricsLoadingRow
        cardClassName={summaryCardClass(true)}
        cards={cardIds.map((id) => ({
          key: id,
          label: branchesSummaryCardLabel(
            id,
            (metricId) => BRANCH_METRIC_DICTIONARY[metricId].label
          ),
        }))}
        loadingDetail={LIST_SUMMARY_LOADING_DETAIL}
        wrapBelow
      />
    ),
    body: renderListLoadingBody({
      copy: BRANCHES_LIST_LOADING_COPY,
      hasData: false,
      isLoading: true,
      loadingLabel: undefined,
      stallPhase: "none",
    }),
  };
}
