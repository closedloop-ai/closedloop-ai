import {
  BranchMetricAvailability,
  BranchMetricId,
} from "@repo/api/src/types/branch-metrics";
import { MatchingTotalPhase } from "@repo/app/shared/lib/matching-total";
import {
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} from "@repo/app/shared/lib/session-cost-labels";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BranchesSessionCostCardId } from "../../lib/branches-summary-card-ids";
import { ApprovedBranchesSummaryCards } from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";

const ALL_LABELS = [
  "Branches",
  // ISS-14615 and ISS-14621.
  "Attributed session cost",
  "Attributed session cost per matching artifact",
  "Median PR size",
  "Total LOC pushed",
  "Merge rate",
  "Pushed LOC per $",
];

function complete(value: number) {
  return {
    current: { state: BranchMetricAvailability.Complete, value },
  } as const;
}

function renderStrip(hiddenCardIds?: ReadonlySet<string>) {
  return render(
    <ApprovedBranchesSummaryCards
      cardClassName="card"
      hiddenCardIds={hiddenCardIds}
      isError={false}
      isPending={false}
      matchingTotal={{ phase: MatchingTotalPhase.Exact, total: 12 }}
      metrics={makeBranchListMetrics({
        activeBranches: complete(12),
        medianPrSize: complete(148),
        mergeRatePct: complete(85),
        pushedLocPerDollar: complete(4),
        totalLocPushed: complete(1000),
      })}
    />
  );
}

describe("ApprovedBranchesSummaryCards reader-hidden cards", () => {
  it("paints all seven when nothing is hidden", () => {
    renderStrip(new Set());

    for (const label of ALL_LABELS) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it("removes only the hidden card and leaves every other figure as computed", () => {
    renderStrip(new Set([BranchMetricId.MedianPrSize]));

    expect(screen.queryByText("Median PR size")).toBeNull();
    expect(screen.queryByText("148 LOC")).toBeNull();
    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.getByText("1,000 LOC")).toBeInTheDocument();
    expect(screen.getByText("Merge rate")).toBeInTheDocument();
  });

  it("lets the reader hide the headline like any other card (ISS-14609)", () => {
    renderStrip(new Set([BranchMetricId.ActiveBranches]));

    expect(screen.queryByText("Branches")).toBeNull();
    expect(screen.getByText("Median PR size")).toBeInTheDocument();
  });

  it("polices the shared session cost labels, not stale copies of them", () => {
    expect(ALL_LABELS).toEqual(
      expect.arrayContaining([
        ATTRIBUTED_SESSION_COST_LABEL,
        ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
      ])
    );
  });

  it("lets the reader hide a session cost card (ISS-14615)", () => {
    renderStrip(new Set([BranchesSessionCostCardId.PerArtifact]));

    expect(
      screen.queryByText(ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL)
    ).toBeNull();
    expect(screen.getByText(ATTRIBUTED_SESSION_COST_LABEL)).toBeInTheDocument();
  });

  it("renders no strip when every card is hidden", () => {
    const { container } = renderStrip(
      new Set([
        ...Object.values(BranchMetricId),
        ...Object.values(BranchesSessionCostCardId),
      ])
    );

    expect(container).toBeEmptyDOMElement();
  });
});
