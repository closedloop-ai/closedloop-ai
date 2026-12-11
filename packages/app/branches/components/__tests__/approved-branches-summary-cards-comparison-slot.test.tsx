import {
  type BranchListMetricValue,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApprovedBranchesSummaryCards } from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";

const DELTA_PLACEHOLDER = "kpi-delta-placeholder";
const DELTA_CHIP = "metric-delta-chip";
const NO_COMPARISON_COPY = "No comparison";
const MERGE_RATE_LABEL = "Merge rate";
const WINDOW_CAPTION = "MoM";
const SCOPE_CAPTION = "of decided PRs";

const PRIOR_WINDOW = {
  startAt: "2026-06-06T00:00:00.000Z",
  endAt: "2026-07-06T00:00:00.000Z",
} as const;

function metricsWithDelta(
  deltaPct:
    | { state: typeof BranchMetricAvailability.Complete; value: number }
    | { state: typeof BranchMetricAvailability.Unavailable; value: null }
    | undefined
) {
  return makeBranchListMetrics({
    label: BranchMetricComparisonLabel.MonthOverMonth,
    mergeRatePct: {
      current: { state: BranchMetricAvailability.Complete, value: 12 },
      comparison: {
        label: BranchMetricComparisonLabel.MonthOverMonth,
        priorWindow: PRIOR_WINDOW,
        deltaPct,
      } as BranchListMetricValue["comparison"],
    },
  });
}

function allTimeMetrics() {
  return makeBranchListMetrics({
    period: BranchMetricPeriod.All,
    label: BranchMetricComparisonLabel.AllTime,
    mergeRatePct: {
      current: { state: BranchMetricAvailability.Complete, value: 12 },
    },
  });
}

const NO_COMPUTABLE_DELTA = {
  state: BranchMetricAvailability.Unavailable,
  value: null,
} as const;

const REAL_DELTA = {
  state: BranchMetricAvailability.Complete,
  value: 12.5,
} as const;

function renderRow({
  enabledFlags,
  metrics,
}: {
  enabledFlags: string[];
  metrics: ReturnType<typeof makeBranchListMetrics>;
}) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        metrics={metrics}
      />
    </FeatureFlagAdapterProvider>
  );
}

function mergeRateCard(): HTMLElement {
  const card = screen.getByText(MERGE_RATE_LABEL).closest("[data-slot='card']");
  if (!card) {
    throw new Error("Merge rate card did not render");
  }
  return card as HTMLElement;
}

describe("ISS-9960 the Branches comparison slot", () => {
  it("still speaks about a measured window whose delta the producer could not state", () => {
    renderRow({
      enabledFlags: [],
      metrics: metricsWithDelta(NO_COMPUTABLE_DELTA),
    });

    const placeholder = within(mergeRateCard()).getByTestId(DELTA_PLACEHOLDER);
    expect(placeholder.textContent).toContain(NO_COMPARISON_COPY);
  });

  it("renders a real delta, with its window label in the chip, beside the figure", () => {
    renderRow({
      enabledFlags: [],
      metrics: metricsWithDelta(REAL_DELTA),
    });

    const card = mergeRateCard();
    expect(within(card).getByTestId(DELTA_CHIP)).toBeInTheDocument();
    expect(card.textContent).toContain(WINDOW_CAPTION);
    expect(within(card).queryByTestId(DELTA_PLACEHOLDER)).toBeNull();
  });

  it("takes the no-comparison path for a comparison carrying no deltaPct", () => {
    renderRow({
      enabledFlags: [],
      metrics: metricsWithDelta(undefined),
    });

    const card = mergeRateCard();
    expect(within(card).getByTestId(DELTA_PLACEHOLDER).textContent).toContain(
      NO_COMPARISON_COPY
    );
    expect(within(card).getByText("12%")).toBeInTheDocument();
    expect(within(card).queryByTestId(DELTA_CHIP)).toBeNull();
  });

  it("renders no slot, and keeps the scope caption, for an all-time range", () => {
    renderRow({
      enabledFlags: [],
      metrics: allTimeMetrics(),
    });

    const card = mergeRateCard();
    expect(within(card).getByText("12%")).toBeInTheDocument();
    expect(card.textContent).toContain(SCOPE_CAPTION);
    expect(within(card).queryByTestId(DELTA_PLACEHOLDER)).toBeNull();
  });
});
