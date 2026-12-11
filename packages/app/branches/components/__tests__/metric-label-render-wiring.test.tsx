import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { PUSHED_LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApprovedBranchesSummaryCards } from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";

const LEGACY_LOC_LABEL = "LOC per $";

function completeListValue(value: number) {
  return {
    current: { state: BranchMetricAvailability.Complete, value },
  } as const;
}

function ratioCard(label: string): HTMLElement {
  const card = screen.getByText(label).closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) {
    throw new Error(`ratio card "${label}" is missing`);
  }
  return card;
}

function renderSettledRow(enabledFlags: readonly string[]) {
  const metrics = makeBranchListMetrics({
    activeBranches: completeListValue(3),
    aiSpendUsd: completeListValue(100),
    canonicalLocPerDollar: completeListValue(4.25),
    medianPrSize: completeListValue(120),
    mergeRatePct: completeListValue(50),
  });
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

function renderLoadingShell(enabledFlags: readonly string[]) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending
        metrics={undefined}
      />
    </FeatureFlagAdapterProvider>
  );
}

describe("ApprovedBranchesSummaryCards LOC-per-dollar label (ISS-10667)", () => {
  it("settled card: names the ratio with the canonical pushed-basis word when the gate is on", () => {
    renderSettledRow([]);

    expect(ratioCard(PUSHED_LOC_PER_DOLLAR_LABEL)).toHaveTextContent(
      "4.25 LOC/$"
    );
    expect(screen.queryByText(LEGACY_LOC_LABEL)).not.toBeInTheDocument();
  });

  it("honest-loading shell: names the still-loading ratio slot with the canonical word when the gate is on", () => {
    renderLoadingShell([]);

    expect(screen.getByText(PUSHED_LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(LEGACY_LOC_LABEL)).not.toBeInTheDocument();
  });
});
