import {
  BRANCH_METRIC_DICTIONARY,
  type BranchListMetricBundle,
  BranchMetricAvailability,
  BranchMetricId,
} from "@repo/api/src/types/branch-metrics";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import { MatchingTotalPhase } from "@repo/app/shared/lib/matching-total";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BRANCHES_HEADLINE_CARD_LABEL } from "../../lib/branches-summary-card-ids";
import { ApprovedBranchesSummaryCards } from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";

const UNWINDOWED_ACTIVE = 769;

const LIST_TOTAL = 87;

const UNKNOWN_RATIO_BUNDLE: BranchListMetricBundle = makeBranchListMetrics({
  cohortSize: 307,
  canonicalLocPerDollar: {
    current: { state: BranchMetricAvailability.Unavailable, value: null },
  },
});

describe("ApprovedBranchesSummaryCards absent-vs-zero truth (ISS-7364)", () => {
  it("renders a knowable zero and an unknown as different tiles", () => {
    render(
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        matchingTotal={{ phase: MatchingTotalPhase.Exact, total: 0 }}
        metrics={UNKNOWN_RATIO_BUNDLE}
      />
    );
    const counted = headlineCard();
    const ratio = cardFor(BranchMetricId.CanonicalLocPerDollar);

    expect(counted).toHaveTextContent("0");
    expect(counted).not.toHaveTextContent("Unavailable");
    expect(counted).not.toHaveTextContent("No data");

    expect(ratio).toHaveTextContent("Unavailable");
    expect(ratio).not.toHaveTextContent("0 LOC/$");
  });
});

describe("ApprovedBranchesSummaryCards window agreement (ISS-12309, ISS-14609)", () => {
  it("counts the list's matching population, not the analytics cohort", () => {
    render(
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        matchingTotal={{ phase: MatchingTotalPhase.Exact, total: LIST_TOTAL }}
        metrics={makeBranchListMetrics({
          cohortSize: 1144,
          activeBranches: {
            current: {
              state: BranchMetricAvailability.Complete,
              value: UNWINDOWED_ACTIVE,
            },
          },
        })}
      />
    );

    expect(headlineCard()).toHaveTextContent(String(LIST_TOTAL));
    expect(headlineCard()).not.toHaveTextContent(String(UNWINDOWED_ACTIVE));
  });
});

function headlineCard(): HTMLElement {
  const card = screen
    .getByText(BRANCHES_HEADLINE_CARD_LABEL)
    .closest("[data-slot='card']");
  if (!(card instanceof HTMLElement)) {
    throw new Error("No headline card rendered");
  }
  return card;
}

function cardFor(id: BranchMetricId): HTMLElement {
  const label = renderedLabel(id);
  const card = screen.getByText(label).closest("[data-slot='card']");
  if (!(card instanceof HTMLElement)) {
    throw new Error(`No metric card rendered for ${label}`);
  }
  return card;
}

function renderedLabel(id: BranchMetricId): string {
  return id === BranchMetricId.CanonicalLocPerDollar
    ? LOC_METRIC_DEFINITION[LocMetricDefinitionId.BranchCanonicalPublicationLoc]
        .canonicalLabel
    : BRANCH_METRIC_DICTIONARY[id].label;
}
