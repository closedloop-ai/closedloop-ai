import {
  BranchMetricAvailability,
  type BranchMetricComparison,
  BranchMetricComparisonLabel,
} from "@repo/api/src/types/branch-metrics";

export const COMPARISON_PERIOD_NOUN: Record<
  BranchMetricComparison["label"],
  string
> = {
  [BranchMetricComparisonLabel.WeekOverWeek]: "week",
  [BranchMetricComparisonLabel.MonthOverMonth]: "month",
  [BranchMetricComparisonLabel.PriorSixtyDays]: "60-day period",
  [BranchMetricComparisonLabel.QuarterOverQuarter]: "quarter",
};

const NO_COMPARISON_REASON: Record<
  Exclude<
    BranchMetricAvailability,
    typeof BranchMetricAvailability.NotApplicable
  >,
  (period: string) => string
> = {
  [BranchMetricAvailability.Unavailable]: (period) =>
    `This ${period} or the one before it is missing data, so the change isn't calculated.`,
  [BranchMetricAvailability.NoData]: (period) =>
    `The previous ${period} has no value to compare against.`,
  [BranchMetricAvailability.Complete]: (period) =>
    `The change from the previous ${period} isn't shown here.`,
  [BranchMetricAvailability.Partial]: (period) =>
    `The change from the previous ${period} isn't shown here.`,
};

export function describeMissingBranchComparison(input: {
  state: BranchMetricAvailability;
  label: BranchMetricComparison["label"];
}): string | undefined {
  if (input.state === BranchMetricAvailability.NotApplicable) {
    return undefined;
  }
  return NO_COMPARISON_REASON[input.state](COMPARISON_PERIOD_NOUN[input.label]);
}
