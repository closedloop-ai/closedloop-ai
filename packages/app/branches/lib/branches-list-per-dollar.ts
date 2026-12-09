import {
  type BranchListMetricBundle,
  type BranchListMetricValue,
  BranchMetricAvailability,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import {
  NUMERATOR_PROVIDER_DESCRIPTORS,
  NumeratorProvider,
  perDollarShortLabelFor,
} from "@repo/api/src/types/numerator-provider";
import { formatPenseroPointsPerDollar } from "@repo/app/shared/lib/format-utils";

export type BranchesListPerDollar = {
  readonly providerId: NumeratorProvider;
  readonly value: BranchListMetricValue;
  readonly label: string;
  readonly caption: string;
  readonly format: (value: number) => string;
  readonly info: { readonly what: string; readonly how: string };
};

export function resolveBranchesListPerDollar(
  bundle: BranchListMetricBundle | undefined,
  options: { readonly locLabel: string }
): BranchesListPerDollar {
  const pensero = bundle?.penseroPointsPerDollar;
  if (isPublishable(pensero?.current)) {
    return penseroPresentation(pensero);
  }
  return locPresentation(bundle, options.locLabel);
}

function locPresentation(
  bundle: BranchListMetricBundle | undefined,
  locLabel: string
): BranchesListPerDollar {
  return {
    providerId: NumeratorProvider.Loc,
    value:
      bundle?.canonicalLocPerDollar ?? bundle?.pushedLocPerDollar ?? ABSENT,
    label: locLabel,
    caption: "lines changed per dollar",
    format: (value) => formatBranchListPerDollar(value, NumeratorProvider.Loc),
    info: {
      what: "Verified publication lines per dollar of total estimated cost, in the selected period.",
      how: "Deduplicated successful-push or merged-PR additions + deletions divided by the total estimated cost of the same branches in this range, each Session's estimated cost counted once with every billing type included.",
    },
  };
}

function penseroPresentation(
  value: BranchListMetricValue
): BranchesListPerDollar {
  return {
    providerId: NumeratorProvider.Pensero,
    value,
    label: perDollarShortLabelFor(NumeratorProvider.Pensero),
    caption: "points delivered per dollar",
    format: (points) =>
      formatBranchListPerDollar(points, NumeratorProvider.Pensero),
    info: {
      what: "Pensero delivery points per dollar of total estimated cost.",
      how: "Every role's share of each Pensero-scored interaction on these branches, counted once per interaction, divided by the SAME total estimated cost the LOC ratio divides, each Session's estimated cost counted once with every billing type included. Pensero delivery history is swept backwards and is never provably complete, so this total is a lower bound.",
    },
  };
}

function isPublishable(
  result: BranchMetricResult<number> | undefined
): result is BranchMetricResult<number> {
  return (
    result?.state === BranchMetricAvailability.Complete ||
    result?.state === BranchMetricAvailability.Partial
  );
}

export function formatBranchListPerDollar(
  value: number,
  providerId: NumeratorProvider
): string {
  const unit = NUMERATOR_PROVIDER_DESCRIPTORS[providerId].shortUnitLabel;
  const figure =
    providerId === NumeratorProvider.Pensero
      ? formatPenseroPointsPerDollar(value)
      : new Intl.NumberFormat(PER_DOLLAR_CARD_LOCALE, {
          maximumFractionDigits: LOC_PER_DOLLAR_CARD_FRACTION_DIGITS,
        }).format(value);
  return `${figure} ${unit}/$`;
}

const PER_DOLLAR_CARD_LOCALE = "en-US";

const LOC_PER_DOLLAR_CARD_FRACTION_DIGITS = 2;

const ABSENT: BranchListMetricValue = {
  current: { state: BranchMetricAvailability.Unavailable, value: null },
};
