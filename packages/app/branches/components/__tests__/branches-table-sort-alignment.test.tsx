import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { LEADING_COLUMN_DATA_ID } from "@repo/design-system/lib/grid-table-v2-rows";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { branchColumnLabel } from "../../lib/branch-column-view-model";
import {
  type BranchRow,
  BranchRowStatus,
  shortRepoName,
} from "../../lib/branch-row";
import {
  BranchSortDir,
  type BranchSortKey,
  sortBranchRows,
} from "../../lib/branch-sort-group";
import { renderBranchStatus } from "../branch-status";
import { BranchesTable } from "../branches-table";

const baseRow: BranchRow = {
  id: "base",
  branchName: "feature/base",
  baseBranch: "main",
  repo: "acme/base",
  owner: "Alex Rivera",
  status: BranchRowStatus.Open,
  prNumber: 42,
  prTitle: "Add feature",
  prUrl: "https://gh/acme/base/pull/42",
  prState: "OPEN",
  checksPassed: 12,
  checksTotal: 12,
  checksStatus: ChecksStatus.Passing,
  behind: 1,
  ahead: 2,
  additions: 10,
  deletions: 5,
  sessionCount: 3,
  commentCount: null,
  lastActivityLabel: "2h ago",
};

const rowHighLoc: BranchRow = {
  ...baseRow,
  id: "high-loc",
  branchName: "feature/high-loc",
  owner: "Sam Lee",
  repo: "acme/api",
  status: BranchRowStatus.Merged,
  additions: 400,
  deletions: 41,
  sessionCount: 1,
  lastActivityAt: "2026-07-20T10:00:00Z",
};
const rowLowLoc: BranchRow = {
  ...baseRow,
  id: "low-loc",
  branchName: "feature/low-loc",
  owner: "Alex Rivera",
  repo: "acme/web",
  status: BranchRowStatus.Open,
  additions: 3,
  deletions: 1,
  sessionCount: 9,
  lastActivityAt: "2026-07-24T10:00:00Z",
};
const rowMidLoc: BranchRow = {
  ...baseRow,
  id: "mid-loc",
  branchName: "feature/mid-loc",
  owner: "Jordan Fox",
  repo: "acme/cli",
  status: BranchRowStatus.Draft,
  additions: 50,
  deletions: 10,
  sessionCount: 5,
  lastActivityAt: "2026-07-22T10:00:00Z",
};

const UNSORTED_ROWS = [rowLowLoc, rowHighLoc, rowMidLoc];

function StatefulBranchesTable({
  rows,
  columnOrder,
  visibleColumns,
}: {
  rows: BranchRow[];
  columnOrder?: readonly string[];
  visibleColumns?: Set<string>;
}) {
  const [sortBy, setSortBy] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<BranchSortDir>(BranchSortDir.Desc);
  const ordered =
    sortBy == null
      ? rows
      : sortBranchRows(rows, sortBy as BranchSortKey, sortDir);
  return (
    <BranchesTable
      columnOrder={columnOrder}
      items={ordered}
      onSort={(column, direction) => {
        setSortBy(column);
        setSortDir(direction as BranchSortDir);
      }}
      sortBy={sortBy}
      sortDir={sortDir}
      visibleColumns={visibleColumns}
    />
  );
}

function dataRowGrids(): { grid: Element; branchName: string }[] {
  const grids = [...document.querySelectorAll("div.grid")];
  const rows: { grid: Element; branchName: string }[] = [];
  for (const grid of grids) {
    const leadName = grid.querySelector(
      ":scope > div:first-child span.font-mono"
    );
    const branchName = leadName?.textContent?.trim() ?? "";
    if (branchName.length > 0) {
      rows.push({ grid, branchName });
    }
  }
  return rows;
}

function renderedBranchOrder(): string[] {
  return dataRowGrids().map((row) => row.branchName);
}

function cellTextInRow(rowName: string, columnId: string): string | null {
  const match = dataRowGrids().find((row) => row.branchName === rowName);
  if (!match) {
    return null;
  }
  const cell = match.grid.querySelector(`[data-column-id="${columnId}"]`);
  return cell?.textContent?.trim() ?? null;
}

function repoLabel(row: BranchRow): string {
  return shortRepoName(row.repo);
}
function statusLabel(row: BranchRow): string {
  const { container, unmount } = render(
    renderBranchStatus(row, row.artifactId ?? row.id)
  );
  const text = container.textContent ?? "";
  unmount();
  return text;
}

function clickSortHeader(label: string): void {
  fireEvent.click(screen.getByRole("button", { name: label }));
}

describe("BranchesTable sort behavior (FEA-4273)", () => {
  it("reorders the rendered rows by real Changes totals when the Changes header is clicked (desc then asc)", () => {
    render(<StatefulBranchesTable rows={UNSORTED_ROWS} />);

    expect(renderedBranchOrder()).toEqual([
      rowLowLoc.branchName,
      rowHighLoc.branchName,
      rowMidLoc.branchName,
    ]);

    clickSortHeader("Changes");
    expect(renderedBranchOrder()).toEqual([
      rowHighLoc.branchName,
      rowMidLoc.branchName,
      rowLowLoc.branchName,
    ]);

    clickSortHeader("Changes");
    expect(renderedBranchOrder()).toEqual([
      rowLowLoc.branchName,
      rowMidLoc.branchName,
      rowHighLoc.branchName,
    ]);
  });

  it("keeps each row's rendered Repository and Status text under its OWN header after a real Changes sort", () => {
    render(<StatefulBranchesTable rows={UNSORTED_ROWS} />);
    clickSortHeader("Changes");

    for (const row of UNSORTED_ROWS) {
      expect(cellTextInRow(row.branchName, "repo")).toBe(repoLabel(row));
      expect(cellTextInRow(row.branchName, "status")).toBe(statusLabel(row));
    }
  });

  it("sorts by every sortable column when its header is clicked", () => {
    render(<StatefulBranchesTable rows={UNSORTED_ROWS} />);

    clickSortHeader("Repository");
    expect(renderedBranchOrder()).toEqual([
      rowLowLoc.branchName,
      rowMidLoc.branchName,
      rowHighLoc.branchName,
    ]);

    clickSortHeader("Status");
    expect(renderedBranchOrder()).toEqual([
      rowLowLoc.branchName,
      rowMidLoc.branchName,
      rowHighLoc.branchName,
    ]);

    clickSortHeader("Linked sessions");
    expect(renderedBranchOrder()).toEqual([
      rowLowLoc.branchName,
      rowMidLoc.branchName,
      rowHighLoc.branchName,
    ]);

    clickSortHeader("Last active");
    expect(renderedBranchOrder()).toEqual([
      rowLowLoc.branchName,
      rowMidLoc.branchName,
      rowHighLoc.branchName,
    ]);
  });

  it("drives a real Changes sort under a saved view that hides Owner and reorders Repository after Status", () => {
    render(
      <StatefulBranchesTable
        columnOrder={["status", "repo", "changes", "sessions", "lastActivity"]}
        rows={UNSORTED_ROWS}
        visibleColumns={
          new Set(["repo", "status", "changes", "sessions", "lastActivity"])
        }
      />
    );

    clickSortHeader("Changes");

    expect(renderedBranchOrder()).toEqual([
      rowHighLoc.branchName,
      rowMidLoc.branchName,
      rowLowLoc.branchName,
    ]);

    const header = screen.getByText("Branch").closest("div.grid");
    expect(header).not.toBeNull();
    const headerText = header?.textContent ?? "";
    expect(headerText).not.toContain(branchColumnLabel("owner"));
    for (const row of UNSORTED_ROWS) {
      expect(cellTextInRow(row.branchName, "owner")).toBeNull();
      expect(cellTextInRow(row.branchName, "repo")).toBe(repoLabel(row));
      expect(cellTextInRow(row.branchName, "status")).toBe(statusLabel(row));
    }
  });

  it("keeps the header column order and the body column order identical after a sort (structural alignment)", () => {
    render(<StatefulBranchesTable rows={UNSORTED_ROWS} />);
    clickSortHeader("Changes");

    const columnIdsOf = (grid: Element) =>
      [...grid.querySelectorAll("[data-column-id]")].map(
        (cell) => cell.getAttribute("data-column-id") ?? ""
      );
    const header = screen.getByText("Branch").closest("div.grid");
    expect(header).not.toBeNull();
    const [leadId, ...headerIds] = columnIdsOf(header as Element);
    expect(leadId).toBe(LEADING_COLUMN_DATA_ID);
    expect(headerIds).toContain("repo");
    expect(headerIds).toContain("status");
    const dataGrids = dataRowGrids();
    expect(dataGrids.length).toBe(UNSORTED_ROWS.length);
    for (const { grid } of dataGrids) {
      expect(columnIdsOf(grid)).toEqual(headerIds);
    }
  });
});
