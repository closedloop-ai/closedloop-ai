import { BRANCHES_SUMMARY_HONEST_LOADING_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import type { BranchAnalytics } from "@repo/api/src/types/branch";
import { BranchViewerScope } from "@repo/api/src/types/branch";
import {
  type BranchListMetricBundle,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricDisclosure,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import { BranchesSummaryCards } from "@repo/app/branches/components/branches-summary-cards";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import type { Decorator, Meta, StoryObj } from "@storybook/react";

const withHonestLoading: Decorator = (Story) => (
  <FeatureFlagAdapterProvider
    adapter={createStaticFeatureFlagAdapter({
      enabledFlags: [],
    })}
  >
    <Story />
  </FeatureFlagAdapterProvider>
);

const meta = {
  title: "Composites v1.0/Branches/Branches Summary Cards",
  component: BranchesSummaryCards,
  tags: ["deprecated", "autodocs"],
  args: { isError: false, isPending: false },
} satisfies Meta<typeof BranchesSummaryCards>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CompleteWithDeltas: Story = {
  args: { analytics: analyticsWith(completeBundle()) },
};

export const Pending: Story = {
  args: { analytics: undefined, isPending: true },
};

export const PendingHonestLoading: Story = {
  args: {
    analytics: undefined,
    approvedReservesDeltaSlot: true,
    isPending: true,
  },
  decorators: [withHonestLoading],
};

export const ErrorState: Story = {
  args: { analytics: undefined, isError: true },
};

export const MixedAvailability: Story = {
  args: { analytics: analyticsWith(mixedBundle()) },
};

export const ValueWithoutComparison: Story = {
  args: { analytics: analyticsWith(uncomparableBundle()) },
};

export const TrendSparklineOnWeb: Story = {
  args: {
    analytics: analyticsWith(seriesBundle()),
  },
};

export const TrendSparklineInDeltaChip: Story = {
  args: {
    analytics: analyticsWith(comparableSeriesBundle()),
  },
};

export const KnowableZeroBesideUnknown: Story = {
  args: { analytics: analyticsWith(knowableZeroBundle()) },
};

function analyticsWith(
  canonicalMetrics: BranchListMetricBundle
): BranchAnalytics {
  return {
    ...makeBranchAnalytics(),
    viewerScope: BranchViewerScope.Self,
    canonicalMetrics,
  };
}

function completeBundle(): BranchListMetricBundle {
  const metric = (value: number, delta: number) => ({
    current: { state: BranchMetricAvailability.Complete, value } as const,
    comparison: {
      label: BranchMetricComparisonLabel.MonthOverMonth,
      priorWindow: {
        startAt: "2026-06-06T00:00:00.000Z",
        endAt: "2026-07-06T00:00:00.000Z",
      },
      deltaPct: {
        state: BranchMetricAvailability.Complete,
        value: delta,
      } as const,
    },
  });
  return {
    ...bundleBase(),
    activeBranches: metric(12, 9),
    locPerDollar: metric(42, 4),
    medianPrSize: metric(318, -8),
    aiSpendUsd: metric(247.5, -6),
    mergeRatePct: metric(82, 5),
  };
}

function mixedBundle(): BranchListMetricBundle {
  const unavailable = {
    current: {
      state: BranchMetricAvailability.Unavailable,
      value: null,
    } as const,
  };
  return {
    ...bundleBase(),
    activeBranches: {
      current: { state: BranchMetricAvailability.Complete, value: 3 },
    },
    locPerDollar: unavailable,
    medianPrSize: {
      current: {
        state: BranchMetricAvailability.Partial,
        value: 318,
        coverage: { included: 4, total: 6 },
        disclosure: BranchMetricDisclosure.PrIncomplete,
      },
    },
    aiSpendUsd: {
      current: {
        state: BranchMetricAvailability.Partial,
        value: 18.4,
        coverage: { included: 4, total: 6 },
        disclosure: BranchMetricDisclosure.CostIncomplete,
      },
    },
    mergeRatePct: {
      current: {
        state: BranchMetricAvailability.Partial,
        value: 82,
        coverage: { included: 5, total: 6 },
        disclosure: BranchMetricDisclosure.DefaultIncomplete,
      },
    },
  };
}

function uncomparableBundle(): BranchListMetricBundle {
  const uncomparable = (value: number) => ({
    current: { state: BranchMetricAvailability.Complete, value } as const,
    comparison: {
      label: BranchMetricComparisonLabel.MonthOverMonth,
      priorWindow: {
        startAt: "2026-06-06T00:00:00.000Z",
        endAt: "2026-07-06T00:00:00.000Z",
      },
      deltaPct: {
        state: BranchMetricAvailability.Unavailable,
        value: null,
      } as const,
    },
  });
  return {
    ...bundleBase(),
    activeBranches: uncomparable(12),
    locPerDollar: uncomparable(42),
    medianPrSize: {
      current: {
        state: BranchMetricAvailability.Partial,
        value: 148,
        coverage: { included: 4, total: 6 },
        disclosure: BranchMetricDisclosure.PrIncomplete,
      },
      comparison: uncomparable(0).comparison,
    },
    aiSpendUsd: uncomparable(247.5),
    mergeRatePct: {
      current: { state: BranchMetricAvailability.Complete, value: 82 },
      comparison: {
        label: BranchMetricComparisonLabel.MonthOverMonth,
        priorWindow: {
          startAt: "2026-06-06T00:00:00.000Z",
          endAt: "2026-07-06T00:00:00.000Z",
        },
        deltaPct: {
          state: BranchMetricAvailability.NotApplicable,
          value: null,
        },
      },
    },
  };
}

function seriesBundle(): BranchListMetricBundle {
  const base = uncomparableBundle();
  return {
    ...base,
    medianPrSize: { ...base.medianPrSize, series: [180, 164, 210, 148, 131] },
    mergeRatePct: { ...base.mergeRatePct, series: [61, 68, 64, 77, 82] },
  };
}

function comparableSeriesBundle(): BranchListMetricBundle {
  const base = seriesBundle();
  return {
    ...base,
    medianPrSize: {
      ...base.medianPrSize,
      comparison: {
        label: BranchMetricComparisonLabel.MonthOverMonth,
        priorWindow: {
          startAt: "2026-06-06T00:00:00.000Z",
          endAt: "2026-07-06T00:00:00.000Z",
        },
        deltaPct: { state: BranchMetricAvailability.Complete, value: -12.4 },
      },
    },
    mergeRatePct: {
      ...base.mergeRatePct,
      comparison: {
        label: BranchMetricComparisonLabel.MonthOverMonth,
        priorWindow: {
          startAt: "2026-06-06T00:00:00.000Z",
          endAt: "2026-07-06T00:00:00.000Z",
        },
        deltaPct: { state: BranchMetricAvailability.Complete, value: 8.1 },
      },
    },
  };
}

function knowableZeroBundle(): BranchListMetricBundle {
  return {
    ...bundleBase(),
    cohortSize: 307,
    activeBranches: {
      current: { state: BranchMetricAvailability.Complete, value: 201 },
    },
    locPerDollar: {
      current: { state: BranchMetricAvailability.Unavailable, value: null },
    },
    medianPrSize: {
      current: { state: BranchMetricAvailability.Complete, value: 395 },
    },
    aiSpendUsd: {
      current: {
        state: BranchMetricAvailability.Partial,
        value: 0,
        disclosure: BranchMetricDisclosure.CostIncomplete,
      },
    },
    mergeRatePct: {
      current: { state: BranchMetricAvailability.Complete, value: 55.6 },
    },
  };
}

function bundleBase() {
  return {
    period: BranchMetricPeriod.ThirtyDays,
    label: BranchMetricComparisonLabel.MonthOverMonth,
    window: {
      startAt: "2026-07-06T00:00:00.000Z",
      endAt: "2026-08-05T00:00:00.000Z",
    },
    cohortSize: 12,
    lastActiveAt: {
      state: BranchMetricAvailability.Complete,
      value: "2026-08-05T12:00:00.000Z",
    } as const,
  };
}
