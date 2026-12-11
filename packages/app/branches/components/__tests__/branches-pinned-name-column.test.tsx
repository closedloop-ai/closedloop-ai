import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type BranchRow, BranchRowStatus } from "../../lib/branch-row";
import { BranchesTable } from "../branches-table";

const ROW: BranchRow = {
  id: "owner%2Fweb::feature",
  branchName: "feature/pinned-name",
  baseBranch: "main",
  repo: "owner/web",
  owner: "Alex Rivera",
  status: BranchRowStatus.Open,
  prNumber: 42,
  prTitle: "Add feature",
  prUrl: "https://gh/owner/web/pull/42",
  prState: "OPEN",
  checksPassed: 12,
  checksTotal: 12,
  checksStatus: "PASSING",
  behind: 1,
  ahead: 2,
  additions: 10,
  deletions: 5,
  sessionCount: 3,
  commentCount: null,
  lastActivityLabel: "2h ago",
};

const STICKY_CLASS = "sticky";
const LEFT_EDGE_CLASS = "left-0";
const OPAQUE_SURFACE_CLASS = "bg-[var(--grid-table-surface,var(--background))]";
const NAME_HEADER_PATTERN = /name/i;

describe("Branches pinned Name column (ISS-6959)", () => {
  it("pins the Name header and body cells", () => {
    renderBranchesTable();

    const nameHeader = screen.getByRole("columnheader", {
      name: NAME_HEADER_PATTERN,
    });
    expect(nameHeader).toHaveClass(STICKY_CLASS);
    expect(nameHeader).toHaveClass(LEFT_EDGE_CLASS);
    expect(nameHeader).toHaveClass(OPAQUE_SURFACE_CLASS);

    const nameCell = leadBodyCell();
    expect(nameCell).toHaveClass(STICKY_CLASS);
    expect(nameCell).toHaveClass(LEFT_EDGE_CLASS);
    expect(nameCell).toHaveClass(OPAQUE_SURFACE_CLASS);
  });

  it("carries the row hover tint on an overlay rather than as its background", () => {
    renderBranchesTable();

    expect(leadBodyCell()).toHaveClass("group-hover:before:bg-muted/40");
    expect(leadBodyCell()).not.toHaveClass("group-hover:bg-muted/40");
  });
});

function renderBranchesTable() {
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <BranchesTable approved items={[ROW]} />
    </FeatureFlagAdapterProvider>
  );
}

function leadBodyCell(): HTMLElement {
  const cell = screen
    .getByText(ROW.branchName)
    .closest('[role="cell"], [role="gridcell"]');
  if (!(cell instanceof HTMLElement)) {
    throw new Error("branch name is not inside a table cell");
  }
  return cell;
}
