import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { useSessionsViewState } from "../../../hooks/use-sessions-view-state";
import { SessionGroupBy } from "../../../lib/session-grouping";
import { sessionsRangeReadout } from "../../../lib/sessions-range-readout";
import {
  SESSIONS_COMMENTS_COLUMN_ID,
  SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS,
  SESSIONS_MERGE_COLUMN_ID,
  SESSIONS_PR_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "../../../lib/sessions-table-columns";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { sessionsColumnLabel } from "./sessions-column-label.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const NATURAL_LAYOUT_CONTAINER_PX = 4000;

const ROW: SessionTableRow = createSessionTableRowFixture({
  autonomy: 88,
  branch: "feat/auth-guard",
  mergeStatusLabel: "Merged",
  model: "opus-4.8",
  name: "Locate DESKTOP_SESSION_JWT_SECRET",
  pullRequestSummaryLabel: "#4380",
  repo: "acme/app",
  status: "Working",
  user: { avatarUrl: null, name: "Pascoe Birchall" },
});

function renderName(row: SessionTableRow, className: string) {
  return (
    <a className={className} href={`/sessions/${row.id}`}>
      {row.name}
    </a>
  );
}

let restoreContainerWidth: (() => void) | null = null;

beforeEach(() => {
  restoreContainerWidth = stubContainerWidthPx(NATURAL_LAYOUT_CONTAINER_PX);
});

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

function headerLabels(): string[] {
  const headerRow = screen.getByText("Session").closest(".grid");
  if (!(headerRow instanceof HTMLElement)) {
    throw new Error("Could not find the sessions table header row");
  }
  return [...headerRow.children]
    .map((cell) => cell.textContent?.trim() ?? "")
    .filter((label) => label.length > 0);
}

describe("Sessions columns — renames and the default-hidden set (ISS-5315)", () => {
  it('names the leading column "Session", not "Session Name"', () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    expect(headerLabels()[0]).toBe("Session");
    expect(headerLabels()).not.toContain("Session Name");
  });

  it('names the branch column "Linked branches", not "Branch"', () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    expect(headerLabels()).toContain("Linked branches");
    expect(headerLabels()).not.toContain("Branch");
  });

  it("renders no PR and no Merge column under the default view state", () => {
    const { result } = renderHook(() => useSessionsViewState(), {
      wrapper: AppCoreStoryProviders,
    });

    render(
      <SessionsTable
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
        visibleColumns={result.current.visibleColumns}
      />
    );

    const labels = headerLabels();
    expect(labels).not.toContain(sessionsColumnLabel(SESSIONS_PR_COLUMN_ID));
    expect(labels).not.toContain(sessionsColumnLabel(SESSIONS_MERGE_COLUMN_ID));
    expect(labels).toEqual([
      "Session",
      "Status",
      "Owner",
      "Autonomy",
      "Repository",
      "Linked branches",
      "Harness",
      "Model",
      "Duration",
      TOTAL_ESTIMATED_COST_LABEL,
      "Last active",
    ]);
  });

  it("hides the optional extra columns by default", () => {
    const { result } = renderHook(() => useSessionsViewState(), {
      wrapper: AppCoreStoryProviders,
    });
    for (const id of SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS) {
      expect(result.current.visibleColumns.has(id)).toBe(false);
    }
    expect([...SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS].sort()).toEqual([
      SESSIONS_COMMENTS_COLUMN_ID,
      "issues",
      "merge",
      "pr",
      "projects",
      "started",
      "tags",
      "updated",
    ]);
  });

  it("folds the PR summary and merge state into the Linked branches cell", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    const branchCell = screen
      .getAllByText("feat/auth-guard")[0]
      .closest('[data-column-id="branches"]');
    expect(branchCell).not.toBeNull();
    expect(branchCell?.textContent).toContain("feat/auth-guard");
    expect(branchCell?.textContent).toContain("#4380");
    expect(branchCell?.textContent).toContain("Merged");
  });

  it("sets only the branch line of the Linked branches tooltip in mono", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    const tooltip = screen
      .getAllByTestId("tooltip-content")
      .find((node) => node.textContent?.includes("#4380"));
    expect(tooltip).toBeDefined();

    const monoLines = [...(tooltip?.querySelectorAll(".font-mono") ?? [])].map(
      (node) => node.textContent
    );
    expect(monoLines).toEqual(["feat/auth-guard"]);
    expect(tooltip?.textContent).not.toContain("·");
  });

  it("still lets a user show PR and Merge from the View menu", () => {
    render(
      <SessionsTable
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
        visibleColumns={new Set(["status", "pr", "merge"])}
      />
    );
    expect(headerLabels()).toContain(
      sessionsColumnLabel(SESSIONS_PR_COLUMN_ID)
    );
    expect(headerLabels()).toContain(
      sessionsColumnLabel(SESSIONS_MERGE_COLUMN_ID)
    );
  });
});

describe("Session column value — the AI title (ISS-5315)", () => {
  it("renders the session's AI-generated title in the lead cell", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    expect(
      screen.getByRole("link", { name: "Locate DESKTOP_SESSION_JWT_SECRET" })
    ).toBeVisible();
  });

  it("falls back to the producer-derived name when no AI title was emitted", () => {
    render(
      <SessionsTable
        items={[{ ...ROW, name: "closedloop-ai" }]}
        mode="expanded"
        renderName={renderName}
      />
    );
    expect(screen.getByRole("link", { name: "closedloop-ai" })).toBeVisible();
  });
});

describe("Row overflow menu — removed (ISS-5315)", () => {
  it("renders no per-row actions trigger when the host supplies none", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    expect(
      screen.queryByRole("button", { name: "Session actions" })
    ).toBeNull();
  });
});

describe("Group by — banded column handling (#4480)", () => {
  it("removes the banded column from the grid and keeps every other one", () => {
    render(
      <SessionsTable
        groupBy={SessionGroupBy.Status}
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
      />
    );

    expect(headerLabels()).not.toContain(
      sessionsColumnLabel(SESSIONS_STATUS_COLUMN_ID)
    );
    expect(headerLabels()).toContain("Harness");
  });

  it("keeps the column when nothing is banded, so the removal is not unconditional", () => {
    render(
      <SessionsTable
        groupBy={SessionGroupBy.None}
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
      />
    );

    expect(headerLabels()).toContain(
      sessionsColumnLabel(SESSIONS_STATUS_COLUMN_ID)
    );
  });

  it("renders a band header carrying the display label and no count", () => {
    render(
      <SessionsTable
        groupBy={SessionGroupBy.Harness}
        items={[ROW, { ...ROW, id: "ses-2" }]}
        mode="expanded"
        renderName={renderName}
      />
    );

    const band = screen.getByRole("button", { expanded: true });
    expect(band).toHaveTextContent("Claude");
    expect(band.textContent?.trim()).toBe("Claude");
  });
});

describe("Sessions pagination readout (ISS-5315)", () => {
  it("states the visible range and the total", () => {
    expect(
      sessionsRangeReadout({
        pageIndex: 0,
        pageSize: 25,
        rowsOnPage: 25,
        total: 240,
      })
    ).toBe("Showing 1-25 of 240 sessions");
  });

  it("bounds the range by the rows actually rendered on the last page", () => {
    expect(
      sessionsRangeReadout({
        pageIndex: 9,
        pageSize: 25,
        rowsOnPage: 7,
        total: 232,
      })
    ).toBe("Showing 226-232 of 232 sessions");
  });

  it("says nothing is shown rather than inventing a range for an empty page", () => {
    expect(
      sessionsRangeReadout({
        pageIndex: 0,
        pageSize: 25,
        rowsOnPage: 0,
        total: 0,
      })
    ).toBe("Showing 0 of 0 sessions");
  });

  it("agrees with itself on a single session", () => {
    expect(
      sessionsRangeReadout({
        pageIndex: 0,
        pageSize: 25,
        rowsOnPage: 1,
        total: 1,
      })
    ).toBe("Showing 1-1 of 1 session");
  });

  it("states no range while the rows on screen are the previous page's", () => {
    expect(
      sessionsRangeReadout({
        isPlaceholderPage: true,
        pageIndex: 9,
        pageSize: 25,
        rowsOnPage: 25,
        total: 240,
      })
    ).toBeNull();
    expect(
      sessionsRangeReadout({
        pageIndex: 9,
        pageSize: 25,
        rowsOnPage: 25,
        total: 240,
      })
    ).toBe("Showing 226-240 of 240 sessions");
  });

  it("states no range on the unsettled paint of an out-of-range page", () => {
    expect(
      sessionsRangeReadout({
        isPlaceholderPage: true,
        pageIndex: 99,
        pageSize: 25,
        rowsOnPage: 0,
        total: 240,
      })
    ).toBeNull();
  });
});
