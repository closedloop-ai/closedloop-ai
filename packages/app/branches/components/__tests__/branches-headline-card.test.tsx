import {
  type BranchListMetricValue,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import {
  MATCHING_TOTAL_UNAVAILABLE,
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BRANCHES_HEADLINE_CARD_LABEL } from "../../lib/branches-summary-card-ids";
import { ApprovedBranchesSummaryCards } from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";
import { BRANCHES_HEADLINE_INFO } from "../branches-headline-card";

const DELTA_CHIP = "metric-delta-chip";
const DELTA_PLACEHOLDER = "kpi-delta-placeholder";
const PRIOR_WINDOW = {
  startAt: "2026-06-06T00:00:00.000Z",
  endAt: "2026-07-06T00:00:00.000Z",
} as const;
const EXACT_TOTAL: MatchingTotal = {
  phase: MatchingTotalPhase.Exact,
  total: 87,
};

function activeWithDelta(deltaPct: number | null): BranchListMetricValue {
  return {
    current: { state: BranchMetricAvailability.Complete, value: 12 },
    comparison: {
      label: BranchMetricComparisonLabel.MonthOverMonth,
      priorWindow: PRIOR_WINDOW,
      deltaPct:
        deltaPct === null
          ? { state: BranchMetricAvailability.Unavailable, value: null }
          : { state: BranchMetricAvailability.Complete, value: deltaPct },
    },
  };
}

function renderRow(
  metrics: ReturnType<typeof makeBranchListMetrics>,
  matchingTotal: MatchingTotal = EXACT_TOTAL,
  isError = false
) {
  return render(
    <ApprovedBranchesSummaryCards
      cardClassName="card"
      isError={isError}
      isPending={false}
      matchingTotal={matchingTotal}
      metrics={metrics}
    />
  );
}

function headlineCard(): HTMLElement {
  const card = screen
    .getByText(BRANCHES_HEADLINE_CARD_LABEL)
    .closest("[data-slot='card']");
  if (!(card instanceof HTMLElement)) {
    throw new Error("No headline card rendered");
  }
  return card;
}

describe("ISS-14609 Branches headline keeps the Active branches delta and popover", () => {
  it("draws the active-count delta beside the matching total", () => {
    renderRow(makeBranchListMetrics({ activeBranches: activeWithDelta(25) }));

    const card = headlineCard();
    expect(within(card).getByText("87")).toBeInTheDocument();
    expect(within(card).getByTestId(DELTA_CHIP)).toBeInTheDocument();
    expect(card.textContent).toContain("MoM");
  });

  it("grades the range-scoped active count over the unwindowed one", () => {
    renderRow(
      makeBranchListMetrics({
        activeBranches: activeWithDelta(null),
        windowScoped: {
          activeBranches: activeWithDelta(25),
          aiSpendUsd: {
            current: {
              state: BranchMetricAvailability.Unavailable,
              value: null,
            },
          },
        },
      })
    );

    expect(within(headlineCard()).getByTestId(DELTA_CHIP)).toBeInTheDocument();
  });

  it("says No comparison when the producer computed no delta", () => {
    renderRow(makeBranchListMetrics({ activeBranches: activeWithDelta(null) }));

    const card = headlineCard();
    expect(within(card).queryByTestId(DELTA_CHIP)).toBeNull();
    expect(within(card).getByTestId(DELTA_PLACEHOLDER).textContent).toContain(
      "No comparison"
    );
  });

  it("grades no movement in a total it does not state", () => {
    renderRow(
      makeBranchListMetrics({ activeBranches: activeWithDelta(25) }),
      MATCHING_TOTAL_UNAVAILABLE
    );

    const card = headlineCard();
    expect(within(card).queryByTestId(DELTA_CHIP)).toBeNull();
    expect(within(card).queryByTestId(DELTA_PLACEHOLDER)).toBeNull();
  });

  it("carries the Active branches popover, with the boundary sentence in a finite range", async () => {
    renderRow(makeBranchListMetrics({ activeBranches: activeWithDelta(25) }));

    await userEvent.click(
      screen.getByRole("button", {
        name: `About ${BRANCHES_HEADLINE_CARD_LABEL}`,
      })
    );

    expect(
      await screen.findByText(BRANCHES_HEADLINE_INFO.what)
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `${BRANCHES_HEADLINE_INFO.how} Comparisons use Branch status at each period boundary.`
      )
    ).toBeInTheDocument();
  });

  it("drops the boundary sentence in All time, which has no comparison", async () => {
    renderRow(
      makeBranchListMetrics({
        period: BranchMetricPeriod.All,
        label: BranchMetricComparisonLabel.AllTime,
        activeBranches: {
          current: { state: BranchMetricAvailability.Complete, value: 12 },
        },
      })
    );

    await userEvent.click(
      screen.getByRole("button", {
        name: `About ${BRANCHES_HEADLINE_CARD_LABEL}`,
      })
    );

    expect(
      await screen.findByText(BRANCHES_HEADLINE_INFO.how)
    ).toBeInTheDocument();
    expect(within(headlineCard()).queryByTestId(DELTA_PLACEHOLDER)).toBeNull();
  });

  it("keeps the popover on a failed analytics read", () => {
    renderRow(makeBranchListMetrics(), EXACT_TOTAL, true);

    expect(
      screen.getByRole("button", {
        name: `About ${BRANCHES_HEADLINE_CARD_LABEL}`,
      })
    ).toBeInTheDocument();
    expect(within(headlineCard()).getByText("87")).toBeInTheDocument();
  });
});
