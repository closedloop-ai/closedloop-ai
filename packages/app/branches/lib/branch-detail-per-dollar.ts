import {
  BranchMetricAvailability,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import {
  NumeratorProvider,
  perDollarLabelFor,
  perDollarUnitLabelFor,
} from "@repo/api/src/types/numerator-provider";
import {
  formatLocPerDollar,
  formatPenseroPointsPerDollar,
} from "@repo/app/shared/lib/format-utils";

export type BranchDetailPerDollar = {
  readonly providerId: NumeratorProvider;
  readonly result: BranchMetricResult<number> | undefined;
  readonly label: string;
  readonly unitLabel: string;
  readonly format: (value: number | null | undefined) => string;
  readonly detail: string;
  readonly unavailableDetail: string;
  readonly info: { readonly what: string; readonly how: string };
};

export type BranchDetailPerDollarMetrics = {
  readonly locPerDollar?: BranchMetricResult<number>;
  readonly populationMatchedLocPerDollar?: BranchMetricResult<number>;
  readonly penseroPointsPerDollar?: BranchMetricResult<number>;
};

export function resolveBranchDetailPerDollar(
  metrics: BranchDetailPerDollarMetrics | undefined,
  options: {
    readonly penseroPointsEnabled: boolean;
    readonly populationMatched: boolean;
  }
): BranchDetailPerDollar {
  const pensero = metrics?.penseroPointsPerDollar;
  if (options.penseroPointsEnabled && isPublishable(pensero)) {
    return penseroPresentation(pensero);
  }
  return locPresentation(metrics, options.populationMatched);
}

function isPublishable(
  result: BranchMetricResult<number> | undefined
): result is BranchMetricResult<number> {
  return (
    result?.state === BranchMetricAvailability.Complete ||
    result?.state === BranchMetricAvailability.Partial
  );
}

function locPresentation(
  metrics: BranchDetailPerDollarMetrics | undefined,
  populationMatched: boolean
): BranchDetailPerDollar {
  return {
    providerId: NumeratorProvider.Loc,
    result:
      (populationMatched
        ? metrics?.populationMatchedLocPerDollar
        : undefined) ?? metrics?.locPerDollar,
    label:
      LOC_METRIC_DEFINITION[LocMetricDefinitionId.BranchDetailPublicationLoc]
        .label,
    unitLabel:
      LOC_METRIC_DEFINITION[LocMetricDefinitionId.BranchDetailPublicationLoc]
        .unitLabel,
    format: formatLocPerDollar,
    detail: "Lifetime verified publication LOC ÷ lifetime qualifying cost",
    unavailableDetail: "No positive lifetime qualifying cost.",
    info: {
      what: "Lifetime verified publication lines per qualifying Session dollar for this Branch.",
      how: "Deduplicated successful-push or merged-PR additions + deletions across the Branch lifetime divided by lifetime Build, Review, and Rework cost. Changing the selected pull request does not change this Branch-level metric.",
    },
  };
}

function penseroPresentation(
  result: BranchMetricResult<number>
): BranchDetailPerDollar {
  return {
    providerId: NumeratorProvider.Pensero,
    result,
    label: perDollarLabelFor(NumeratorProvider.Pensero),
    unitLabel: perDollarUnitLabelFor(NumeratorProvider.Pensero),
    format: formatPenseroPointsPerDollar,
    detail: "Lifetime Pensero delivery points ÷ lifetime qualifying cost",
    unavailableDetail: "No positive lifetime qualifying cost.",
    info: {
      what: "Lifetime Pensero delivery points per qualifying Session dollar for this Branch.",
      how: "Every role's share of each Pensero-scored interaction on this Branch, counted once per interaction, divided by the same lifetime Build, Review, and Rework cost the LOC ratio uses. Changing the selected pull request does not change this Branch-level metric.",
    },
  };
}
