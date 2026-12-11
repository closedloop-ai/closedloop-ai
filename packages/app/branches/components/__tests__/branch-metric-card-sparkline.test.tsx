import {
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
} from "@repo/api/src/types/branch-metrics";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApprovedBranchesSummaryCards } from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";

const SERIES = [10, 14, 9, 22, 30, 26];

const SIZE_VALUE_TEXT = /148 LOC/;

const SIZE_WITH_COMPARISON = {
  current: { state: BranchMetricAvailability.Complete, value: 148 },
  comparison: {
    label: BranchMetricComparisonLabel.MonthOverMonth,
    priorWindow: {
      startAt: "2026-06-06T00:00:00.000Z",
      endAt: "2026-07-06T00:00:00.000Z",
    },
    deltaPct: { state: BranchMetricAvailability.Complete, value: -12 },
  },
  series: SERIES,
} as const;

const SIZE_WITHOUT_COMPARISON = {
  current: { state: BranchMetricAvailability.Complete, value: 148 },
  comparison: {
    label: BranchMetricComparisonLabel.MonthOverMonth,
    priorWindow: {
      startAt: "2026-06-06T00:00:00.000Z",
      endAt: "2026-07-06T00:00:00.000Z",
    },
    deltaPct: { state: BranchMetricAvailability.Unavailable, value: null },
  },
  series: SERIES,
} as const;

function renderStrip({
  comparable = false,
  series,
}: {
  comparable?: boolean;
  series: readonly number[] | undefined;
}) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        metrics={makeBranchListMetrics({
          medianPrSize: {
            ...(comparable ? SIZE_WITH_COMPARISON : SIZE_WITHOUT_COMPARISON),
            series,
          },
        })}
      />
    </FeatureFlagAdapterProvider>
  );
}

function sizeCard(): Element | null | undefined {
  return screen.getByText(SIZE_VALUE_TEXT).closest("[data-slot='card']");
}

describe("Branches metric card sparkline (ISS-10363 / ISS-10544)", () => {
  it("draws the series on a card with no comparison", () => {
    renderStrip({ series: SERIES });
    expect(sizeCard()?.querySelectorAll("svg polyline")).toHaveLength(1);
  });

  it("draws nothing when the producer sent no series", () => {
    renderStrip({ series: undefined });
    expect(sizeCard()?.querySelectorAll("svg polyline")).toHaveLength(0);
  });

  it("draws the series inside the chip on a card that HAS a comparable delta", () => {
    renderStrip({ comparable: true, series: SERIES });
    expect(sizeCard()?.querySelectorAll("svg polyline")).toHaveLength(1);
  });
});
