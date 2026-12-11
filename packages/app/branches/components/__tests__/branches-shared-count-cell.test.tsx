import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { type BranchRow, BranchRowStatus } from "../../lib/branch-row";
import { BranchesTable } from "../branches-table";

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

const SESSIONS_HREF = "/branches/owner%2Fweb::feature/sessions";
const LINKED_SESSION_LINK_PATTERN = /linked session/;

function renderTable({
  row = ROW,
  linked = true,
}: {
  row?: BranchRow;
  linked?: boolean;
}) {
  return render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <BranchesTable
        getSessionsHref={linked ? () => SESSIONS_HREF : undefined}
        items={[row]}
        mode="expanded"
      />
    </AppCoreStoryProviders>
  );
}

describe("Branches Linked Sessions cell (ISS-6384)", () => {
  it("keeps the linked-sessions count a named link under the shared cell", () => {
    renderTable({});

    expect(
      screen.getByRole("link", { name: "3 linked sessions" })
    ).toHaveAttribute("href", SESSIONS_HREF);
  });

  it("names a single linked session in the singular", () => {
    renderTable({ row: { ...ROW, sessionCount: 1 } });

    expect(
      screen.getByRole("link", { name: "1 linked session" })
    ).toBeInTheDocument();
  });

  it("offers no link for a zero count under the shared cell", () => {
    renderTable({ row: { ...ROW, sessionCount: 0 } });

    expect(
      screen.queryByRole("link", { name: LINKED_SESSION_LINK_PATTERN })
    ).toBeNull();
    expect(screen.getByText("No linked sessions")).toBeInTheDocument();
  });

  it("offered no link for a zero count before the shared cell either", () => {
    renderTable({ row: { ...ROW, sessionCount: 0 } });

    expect(
      screen.queryByRole("link", { name: LINKED_SESSION_LINK_PATTERN })
    ).toBeNull();
  });

  it("reports a count that cannot be real as unavailable, not as none", () => {
    renderTable({ row: { ...ROW, sessionCount: -1 } });

    expect(screen.getByText("linked sessions unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No linked sessions")).toBeNull();
  });

  it("renders a plain count with no link when the host supplies no route", () => {
    renderTable({ linked: false });

    expect(
      screen.queryByRole("link", { name: LINKED_SESSION_LINK_PATTERN })
    ).toBeNull();
    expect(screen.getByText("3 linked sessions")).toBeInTheDocument();
  });
});
