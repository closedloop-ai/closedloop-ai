import {
  type BranchListMetricValue,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import {
  makeBranchAnalytics,
  makeBranchListMetrics,
} from "@repo/app/branches/components/branch-analytics-fixtures";
import {
  BranchesListSurfaceV2Preview,
  type BranchesListSurfaceV2PreviewSummaryState,
} from "@repo/app/branches/components/branches-list-surface-v2-demo";
import { BRANCH_SAMPLE_ROWS } from "@repo/app/branches/lib/branch-sample-data";

export function PreviewAdapterStory({
  rows = PREVIEW_STORY_ROWS,
  summaryState,
}: {
  rows?: typeof PREVIEW_STORY_ROWS;
  summaryState: BranchesListSurfaceV2PreviewSummaryState;
}) {
  return (
    <div className="flex h-svh min-h-0 flex-col">
      <h1 className="sr-only">Branches</h1>
      <BranchesListSurfaceV2Preview
        now={PREVIEW_STORY_NOW}
        resolveSummaryCards={() => PREVIEW_STORY_ANALYTICS}
        rows={rows}
        summaryState={summaryState}
        surfaceProps={{
          renderBranchLink: ({ children, className }) => (
            <button className={`${className} text-left`} type="button">
              {children}
            </button>
          ),
        }}
      />
    </div>
  );
}

function makePreviewStoryRows() {
  return Array.from({ length: PREVIEW_STORY_ROW_COUNT }, (_, index) => {
    const source = BRANCH_SAMPLE_ROWS[index % BRANCH_SAMPLE_ROWS.length]!;
    return {
      ...source,
      branchName: `agent/preview-adapter-${index}`,
      canonicalIdentity: `preview-adapter-${index}`,
      id: `preview-adapter-${index}`,
      lastActivityAt: new Date(
        PREVIEW_STORY_NOW.getTime() - index * PREVIEW_STORY_HOUR_MS
      ).toISOString(),
      lastActivityLabel: index === 0 ? "just now" : `${index}h ago`,
      ownerKey: source.ownerKey ?? `preview:${source.owner.toLowerCase()}`,
    };
  });
}

function completePreviewMetric(value: number): BranchListMetricValue {
  return {
    current: { state: BranchMetricAvailability.Complete, value },
  };
}

const PREVIEW_STORY_ROW_COUNT = 36;
const PREVIEW_STORY_NOW = new Date("2026-07-29T00:00:00.000Z");
const PREVIEW_STORY_HOUR_MS = 60 * 60 * 1000;
export const PREVIEW_STORY_ROWS = makePreviewStoryRows();
const PREVIEW_STORY_ANALYTICS = makeBranchAnalytics({
  canonicalMetrics: makeBranchListMetrics({
    activeBranches: completePreviewMetric(19),
    aiSpendUsd: completePreviewMetric(1862),
    canonicalLocPerDollar: completePreviewMetric(42.7),
    cohortSize: PREVIEW_STORY_ROW_COUNT,
    label: BranchMetricComparisonLabel.MonthOverMonth,
    lastActiveAt: {
      state: BranchMetricAvailability.Complete,
      value: PREVIEW_STORY_NOW.toISOString(),
    },
    medianPrSize: completePreviewMetric(384),
    mergeRatePct: completePreviewMetric(73),
    period: BranchMetricPeriod.ThirtyDays,
    totalLocPushed: completePreviewMetric(12_840),
  }),
});
