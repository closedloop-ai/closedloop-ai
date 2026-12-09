import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  type BranchRow,
  BranchRowStatus,
  RENDER_MISSING,
  RENDER_UNATTRIBUTED,
} from "../../lib/branch-row";
import { BRANCHES_TABLE_COLUMN_SPECS, BranchesTable } from "../branches-table";

const ROW: BranchRow = {
  id: "owner%2Fweb::feature",
  branchName: "feature/full",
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

describe("BranchesTable card fallback (FEA-3865)", () => {
  it("renders the card header with the branch name and opens the row menu from the card", () => {
    render(<BranchesTable items={[ROW]} mode="compact" />);

    expect(screen.getByText("feature/full")).toBeInTheDocument();
    expect(screen.getByText("Repository").tagName).toBe("DT");

    // ISS-14491: the card has no "..." trigger; a right-click on the card opens
    // the same row menu the grid row does.
    expect(screen.queryByRole("button", { name: "Branch actions" })).toBeNull();
    fireEvent.contextMenu(screen.getByText("feature/full"));
    expect(
      screen.getByRole("menuitem", { name: "Copy branch name" })
    ).toBeInTheDocument();
  });

  it("renders the optional extra column in the card body", () => {
    render(
      <BranchesTable
        extraColumnLabel="Version"
        items={[ROW]}
        mode="compact"
        renderExtraColumn={() => <span>v3</span>}
      />
    );

    const extraLabel = screen.getByText("Version");
    expect(extraLabel.tagName).toBe("DT");
    expect(screen.getByText("v3")).toBeInTheDocument();
  });

  // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13144.
  it.skip("drops columns that render empty from the card body instead of listing dash lines", () => {
    const sparseRow: BranchRow = {
      ...ROW,
      id: "owner%2Fweb::sparse",
      repo: RENDER_MISSING,
      owner: RENDER_UNATTRIBUTED,
      sessionCount: 0,
      prNumber: null,
      prTitle: null,
      prUrl: null,
      prState: null,
      checksPassed: null,
      checksTotal: null,
      checksStatus: null,
    };
    render(<BranchesTable items={[sparseRow]} mode="compact" />);

    expect(screen.getByText("Last active")).toBeInTheDocument();

    for (const columnId of ["repo", "owner", "sessions", "pr", "checks"]) {
      expect(
        screen.queryByText(branchesColumnLabel(columnId))
      ).not.toBeInTheDocument();
    }
  });
});

function branchesColumnLabel(columnId: string): string {
  const spec = BRANCHES_TABLE_COLUMN_SPECS.find(
    (entry) => entry.id === columnId
  );
  if (!spec) {
    throw new Error(`no column spec for "${columnId}"`);
  }
  return spec.label;
}
