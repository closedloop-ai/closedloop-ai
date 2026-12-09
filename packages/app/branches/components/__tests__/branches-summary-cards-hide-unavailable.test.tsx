import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";
import {
  MATCHING_TOTAL_UNAVAILABLE,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import {
  makeBranchAnalytics,
  makeBranchListMetrics,
} from "../branch-analytics-fixtures";
import { BranchesSummaryCards } from "../branches-summary-cards";

const LOC_PER_DOLLAR = "Pushed LOC per $";
const MEDIAN_PR_SIZE = "Median PR size";
const MERGE_RATE = "Merge rate";

const HEADLINE = "Branches";
const UNAVAILABLE_CAPTION = "Unavailable";

function complete(value: number) {
  return {
    current: { state: BranchMetricAvailability.Complete, value },
  } as const;
}

function absent(
  state:
    | typeof BranchMetricAvailability.NoData
    | typeof BranchMetricAvailability.NotApplicable
    | typeof BranchMetricAvailability.Unavailable
) {
  return { current: { state, value: null } } as const;
}

function oneUnavailableRow() {
  return makeBranchListMetrics({
    activeBranches: complete(7),
    canonicalLocPerDollar: complete(4),
    medianPrSize: absent(BranchMetricAvailability.Unavailable),
    mergeRatePct: complete(80),
    totalLocPushed: complete(1000),
  });
}

function renderRow({
  metrics,
  ...props
}: {
  metrics: ReturnType<typeof makeBranchListMetrics> | undefined;
} & Partial<ComponentProps<typeof BranchesSummaryCards>>) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <BranchesSummaryCards
        analytics={
          metrics
            ? makeBranchAnalytics({ canonicalMetrics: metrics })
            : undefined
        }
        isError={false}
        isPending={false}
        matchingTotal={{ phase: MatchingTotalPhase.Exact, total: 7 }}
        {...props}
      />
    </FeatureFlagAdapterProvider>
  );
}

describe("BranchesSummaryCards approved row, metric-card-hide-unavailable", () => {
  it("removes that card from the live approved row", () => {
    renderRow({ metrics: oneUnavailableRow() });

    expect(screen.queryByText(MEDIAN_PR_SIZE)).not.toBeInTheDocument();
    expect(screen.queryByText(UNAVAILABLE_CAPTION)).not.toBeInTheDocument();
    for (const label of [HEADLINE, LOC_PER_DOLLAR, MERGE_RATE]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it("keeps the ratio card on screen when the ratio is absent", () => {
    renderRow({
      metrics: makeBranchListMetrics({
        activeBranches: complete(7),
        canonicalLocPerDollar: absent(BranchMetricAvailability.Unavailable),
        medianPrSize: complete(148),
        mergeRatePct: complete(80),
        totalLocPushed: complete(1000),
      }),
    });

    expect(screen.getByText(LOC_PER_DOLLAR)).toBeInTheDocument();
    expect(screen.getByText(UNAVAILABLE_CAPTION)).toBeInTheDocument();
  });

  it("still renders every card while the read is pending", () => {
    renderRow({ isPending: true, metrics: undefined });
    expect(screen.getByText(LOC_PER_DOLLAR)).toBeInTheDocument();
    // The headline, ISS-14615/ISS-14621's two session cost cards, four metrics.
    expect(screen.getAllByText(LIST_SUMMARY_LOADING_DETAIL).length).toBe(7);
  });

  it("still renders every card when the read FAILED", () => {
    renderRow({ isError: true, metrics: undefined });

    // The headline's own read did not fail, so only the four metrics and
    // ISS-14615/ISS-14621's two session cost cards say so.
    expect(screen.getByText(LOC_PER_DOLLAR)).toBeInTheDocument();
    expect(screen.getAllByText("Unavailable").length).toBe(6);
  });

  it("renders a real zero ratio, which is a fact about the population", () => {
    renderRow({
      metrics: makeBranchListMetrics({
        activeBranches: complete(7),
        aiSpendUsd: complete(0),
        canonicalLocPerDollar: complete(0),
        medianPrSize: complete(148),
        mergeRatePct: complete(80),
      }),
    });
    expect(screen.getByText(LOC_PER_DOLLAR)).toBeInTheDocument();
    expect(screen.getByText("0 LOC/$")).toBeInTheDocument();
  });

  it("keeps an N/A card, because not-applicable is an answer and not an absence", () => {
    renderRow({
      metrics: makeBranchListMetrics({
        activeBranches: complete(7),
        aiSpendUsd: complete(120),
        canonicalLocPerDollar: absent(BranchMetricAvailability.NotApplicable),
        medianPrSize: complete(148),
        mergeRatePct: complete(80),
      }),
    });
    expect(screen.getByText(LOC_PER_DOLLAR)).toBeInTheDocument();

    expect(screen.getAllByText("N/A").length).toBe(2);
  });

  it("hides a no_data card too, which is the same claim as unavailable", () => {
    renderRow({
      metrics: makeBranchListMetrics({
        activeBranches: complete(7),
        canonicalLocPerDollar: complete(4),
        medianPrSize: absent(BranchMetricAvailability.NoData),
        mergeRatePct: complete(80),
        totalLocPushed: complete(1000),
      }),
    });
    expect(screen.queryByText(MEDIAN_PR_SIZE)).not.toBeInTheDocument();
  });

  it("keeps the whole row when EVERY card would go, rather than emptying it", () => {
    renderRow({
      matchingTotal: MATCHING_TOTAL_UNAVAILABLE,
      metrics: makeBranchListMetrics(),
    });
    for (const label of [
      HEADLINE,
      LOC_PER_DOLLAR,
      MEDIAN_PR_SIZE,
      MERGE_RATE,
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });
});
