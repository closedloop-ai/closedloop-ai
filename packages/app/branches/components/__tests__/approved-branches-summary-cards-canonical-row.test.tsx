import {
  BRANCH_METRIC_DICTIONARY,
  BranchMetricAvailability,
  BranchMetricId,
} from "@repo/api/src/types/branch-metrics";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApprovedBranchesSummaryCards } from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";

const CANONICAL_ROW = [
  "Branches",
  // ISS-14615 and ISS-14621.
  "Attributed session cost",
  "Attributed session cost per matching artifact",
  "Median PR size",
  "Total LOC pushed",
  "Merge rate",
  "Pushed LOC per $",
];

const SPEND_CARD_LABEL = BRANCH_METRIC_DICTIONARY[BranchMetricId.AiSpend].label;
const PUSHED_CARD_LABEL = "Total LOC pushed";
const RATIO_CARD_LABEL = "Pushed LOC per $";

function complete(value: number) {
  return {
    current: { state: BranchMetricAvailability.Complete, value },
  } as const;
}

const UNAVAILABLE = {
  current: { state: BranchMetricAvailability.Unavailable, value: null },
} as const;

const NOT_APPLICABLE = {
  current: { state: BranchMetricAvailability.NotApplicable, value: null },
} as const;

function metricsWithCanonicalFields() {
  return makeBranchListMetrics({
    activeBranches: complete(12),
    medianPrSize: complete(148),
    mergeRatePct: complete(85),
    totalLocPushed: complete(1000),
    pushedLocPerDollar: complete(4),
    aiSpendUsd: complete(250),
  });
}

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

function renderedCards(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>("[data-slot='card']")];
}

function cardIndexFor(cards: HTMLElement[], label: string): number {
  return cards.findIndex((card) => card.textContent?.includes(label));
}

describe("ISS-9957 the canonical Branches row", () => {
  it("renders the seven cards in their fixed order with Pushed LOC per $ last", () => {
    const { container } = renderRow({
      enabledFlags: [],
      metrics: metricsWithCanonicalFields(),
    });

    const cards = renderedCards(container);
    expect(cards).toHaveLength(CANONICAL_ROW.length);
    const positions = CANONICAL_ROW.map((label) => cardIndexFor(cards, label));

    expect(positions).toEqual(CANONICAL_ROW.map((_label, index) => index));
  });

  it("drops the AI spend card and puts Total LOC pushed in its slot", () => {
    renderRow({
      enabledFlags: [],
      metrics: metricsWithCanonicalFields(),
    });

    expect(screen.queryByText(SPEND_CARD_LABEL)).toBeNull();

    expect(screen.getByText(PUSHED_CARD_LABEL)).toBeInTheDocument();
    expect(screen.getByText("1,000 LOC")).toBeInTheDocument();
  });
});

describe("ISS-9958 Pushed LOC per $ is never retired by the hide gate", () => {
  it("renders the ratio card even when its value is not computable", () => {
    const { container } = renderRow({
      enabledFlags: [],
      metrics: makeBranchListMetrics({
        activeBranches: complete(12),
        medianPrSize: complete(148),
        mergeRatePct: complete(85),
        totalLocPushed: complete(1000),

        pushedLocPerDollar: UNAVAILABLE,
      }),
    });

    expect(screen.getByText(RATIO_CARD_LABEL)).toBeInTheDocument();
    expect(renderedCards(container)).toHaveLength(CANONICAL_ROW.length);
  });

  it("labels a not-applicable ratio N/A rather than No data", () => {
    renderRow({
      enabledFlags: [],
      metrics: makeBranchListMetrics({
        activeBranches: complete(12),
        medianPrSize: complete(148),
        mergeRatePct: complete(85),
        totalLocPushed: complete(1000),
        pushedLocPerDollar: NOT_APPLICABLE,
      }),
    });

    const card = screen
      .getByText(RATIO_CARD_LABEL)
      .closest("[data-slot='card']");
    expect(card?.textContent).toContain("N/A");
    expect(card?.textContent).not.toContain("No data");
  });

  it("still retires a non-exempt card in the same configuration", () => {
    const { container } = renderRow({
      enabledFlags: [],
      metrics: makeBranchListMetrics({
        activeBranches: complete(12),
        medianPrSize: complete(148),
        mergeRatePct: complete(85),
        totalLocPushed: UNAVAILABLE,
        pushedLocPerDollar: complete(4),
      }),
    });

    expect(screen.queryByText(PUSHED_CARD_LABEL)).toBeNull();
    expect(renderedCards(container)).toHaveLength(CANONICAL_ROW.length - 1);
  });
});

describe("ISS-9956 Pushed LOC per $ reads the canonical total-estimated-cost ratio", () => {
  const CANONICAL_RATIO = 731;
  const SHIPPED_RATIO = 912;

  it("renders the canonical ratio, not the shipped one", () => {
    renderRow({
      enabledFlags: [],
      metrics: makeBranchListMetrics({
        canonicalLocPerDollar: complete(CANONICAL_RATIO),
        locPerDollar: complete(SHIPPED_RATIO),
      }),
    });

    expect(screen.getByText(`${CANONICAL_RATIO} LOC/$`)).toBeInTheDocument();

    expect(screen.queryByText(`${SHIPPED_RATIO} LOC/$`)).toBeNull();
  });

  it("falls back to the shipped ratio when the producer omits the canonical field", () => {
    renderRow({
      enabledFlags: [],
      metrics: makeBranchListMetrics({
        pushedLocPerDollar: complete(SHIPPED_RATIO),
      }),
    });

    expect(screen.getByText(`${SHIPPED_RATIO} LOC/$`)).toBeInTheDocument();
  });
});
