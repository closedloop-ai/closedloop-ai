"use client";

import {
  type BranchListMetricBundle,
  type BranchListMetricValue,
  BranchMetricComparisonLabel,
} from "@repo/api/src/types/branch-metrics";
import { MatchingTotalCard } from "@repo/app/shared/components/matching-total-card";
import { useMetricDeltaTreatment } from "@repo/app/shared/feature-flags/use-metric-delta-treatment";
import {
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { BRANCHES_HEADLINE_CARD_LABEL } from "../lib/branches-summary-card-ids";
import {
  comparisonDelta,
  comparisonPlaceholder,
} from "./approved-branch-metric-card";

export const BRANCHES_HEADLINE_INFO = {
  what: "Branches still in progress (not merged, closed, or canceled).",
  how: "Based on the Branch status already stored in ClosedLoop; no live GitHub request is made for this metric.",
};

const BRANCHES_HEADLINE_COMPARISON_HOW =
  "Comparisons use Branch status at each period boundary.";

export function BranchesHeadlineCard({
  className,
  isError,
  matchingTotal,
  metrics,
}: {
  className: string;
  isError: boolean;
  matchingTotal: MatchingTotal;
  metrics: BranchListMetricBundle | undefined;
}) {
  const deltaTreatment = useMetricDeltaTreatment();
  const comparable =
    !isError &&
    metrics !== undefined &&
    matchingTotal.phase === MatchingTotalPhase.Exact;
  const info = headlineInfo(metrics?.label);
  if (!comparable) {
    return (
      <MatchingTotalCard
        className={className}
        info={info}
        label={BRANCHES_HEADLINE_CARD_LABEL}
        matchingTotal={matchingTotal}
      />
    );
  }
  const metric = activeBranchesMetric(metrics);
  const delta = comparisonDelta(metric);
  if (delta === undefined) {
    return (
      <MatchingTotalCard
        className={className}
        deltaPlaceholder={comparisonPlaceholder(metric, metrics.label)}
        info={info}
        label={BRANCHES_HEADLINE_CARD_LABEL}
        matchingTotal={matchingTotal}
        sparkline={metric.series}
        sparklineWithoutDelta
      />
    );
  }
  return (
    <MatchingTotalCard
      className={className}
      delta={delta}
      deltaLabel={metrics.label}
      deltaPolarity={MetricPolarity.HigherIsBetter}
      deltaTreatment={deltaTreatment}
      info={info}
      label={BRANCHES_HEADLINE_CARD_LABEL}
      matchingTotal={matchingTotal}
      sparkline={metric.series}
    />
  );
}

function activeBranchesMetric(
  bundle: BranchListMetricBundle
): BranchListMetricValue {
  return bundle.windowScoped?.activeBranches ?? bundle.activeBranches;
}

function headlineInfo(
  label: BranchMetricComparisonLabel | undefined
): typeof BRANCHES_HEADLINE_INFO {
  if (label === undefined || label === BranchMetricComparisonLabel.AllTime) {
    return BRANCHES_HEADLINE_INFO;
  }
  return {
    ...BRANCHES_HEADLINE_INFO,
    how: `${BRANCHES_HEADLINE_INFO.how} ${BRANCHES_HEADLINE_COMPARISON_HOW}`,
  };
}
