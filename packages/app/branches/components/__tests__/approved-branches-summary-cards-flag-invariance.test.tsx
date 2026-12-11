import {
  BRANCH_METRIC_DICTIONARY,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricDisclosure,
  BranchMetricId,
} from "@repo/api/src/types/branch-metrics";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { BRANCHES_COHORT_TRANSPARENCY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ApprovedBranchesSummaryCards } from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";

const EVERY_FLAG: readonly string[] = [
  BRANCHES_COHORT_TRANSPARENCY_FEATURE_FLAG_KEY,
];

const PARTIAL_LOC_PER_DOLLAR = {
  current: {
    state: BranchMetricAvailability.Partial,
    value: 1234.5,
    coverage: { included: 4, total: 6 },
    disclosure: BranchMetricDisclosure.CostIncomplete,
  },
  comparison: {
    label: BranchMetricComparisonLabel.MonthOverMonth,
    priorWindow: {
      startAt: "2026-06-06T00:00:00.000Z",
      endAt: "2026-07-06T00:00:00.000Z",
    },
    deltaPct: { state: BranchMetricAvailability.Unavailable, value: null },
  },
} as const;

const CARD_SLOT = "[data-slot='card']";
const RATIO_READING = /[\d,]+(?:\.\d+)?\s*LOC\/\$/g;
const SPEND_FIGURE = /\$20\.39/;
const AI_SPEND_LABEL = BRANCH_METRIC_DICTIONARY[BranchMetricId.AiSpend].label;

function locPerDollarReadingsWith(
  enabledFlags: readonly string[]
): readonly string[] {
  const { container } = render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [...enabledFlags],
      })}
    >
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        metrics={makeBranchListMetrics({
          canonicalLocPerDollar: PARTIAL_LOC_PER_DOLLAR,
        })}
      />
    </FeatureFlagAdapterProvider>
  );
  const card = [...container.querySelectorAll(CARD_SLOT)].find((node) =>
    node.textContent?.includes("LOC/$")
  );
  if (!card) {
    throw new Error("LOC per $ card did not render");
  }
  return [...(card.textContent ?? "").matchAll(RATIO_READING)].map(
    ([reading]) => reading
  );
}

afterEach(() => {
  cleanup();
});

describe("ISS-9972 the Branches cost basis does not vary with flag state", () => {
  it("states the same LOC per $ reading with every flag on and with none on", () => {
    const allOn = locPerDollarReadingsWith(EVERY_FLAG);
    cleanup();
    const allOff = locPerDollarReadingsWith([]);

    expect(allOn).toEqual(["1,234.5 LOC/$"]);
    expect(allOff).toEqual(allOn);
  });

  it("renders no standalone AI spend dollar card in either flag state", () => {
    for (const enabledFlags of [EVERY_FLAG, []]) {
      cleanup();
      render(
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({
            enabledFlags: [...enabledFlags],
          })}
        >
          <ApprovedBranchesSummaryCards
            cardClassName="card"
            isError={false}
            isPending={false}
            metrics={makeBranchListMetrics({
              aiSpendUsd: {
                current: {
                  state: BranchMetricAvailability.Complete,
                  value: 20.39,
                },
              },
              canonicalLocPerDollar: PARTIAL_LOC_PER_DOLLAR,
            })}
          />
        </FeatureFlagAdapterProvider>
      );

      expect(screen.queryByText(SPEND_FIGURE)).toBeNull();
      expect(screen.queryByText(AI_SPEND_LABEL, { exact: false })).toBeNull();
    }
  });
});
