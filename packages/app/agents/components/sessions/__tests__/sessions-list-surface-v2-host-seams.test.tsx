import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { pinSessionFixtureClock } from "@repo/app/test/mocks/session-fixture-clock";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSIONS_COLUMN_SPECS,
  SESSIONS_DATA_COLUMN_ORDER,
  SESSIONS_ISSUES_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_ID,
} from "../../../lib/sessions-table-columns";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import type { SessionsListViewState } from "../sessions-list-view-state";
import { renderWithNav } from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const LAST_ACTIVITY_LABEL = "17 minutes ago";

const ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({
    id: "ses-1",
    lastActivityLabel: LAST_ACTIVITY_LABEL,
    name: "agent/first-row",
    repo: "closedloop-ai/closedloop-ai",
    status: "Active",
    user: { avatarUrl: null, id: "user-pascoe", name: "Pascoe Birchall" },
  }),
];

const SESSION_NAME = "agent/first-row";

function viewWith(columnIds: readonly string[]): SessionsListViewState {
  return {
    sortBy: null,
    sortDir: "asc",
    grouping: EMPTY_TABLE_GROUPING,
    facets: DEFAULT_SESSION_FACET_FILTERS,
    dateRange: DEFAULT_DATE_RANGE,
    visibleColumnIds: new Set(columnIds),
    page: 0,
    scopeUserId: null,
  };
}

function controlled(columnIds: readonly string[]) {
  return { value: viewWith(columnIds), onChange: () => undefined };
}

function specWidth(columnId: string): string {
  const spec = SESSIONS_COLUMN_SPECS.find((entry) => entry.id === columnId);
  if (!spec) {
    throw new Error(`no column spec for "${columnId}"`);
  }
  return spec.width;
}

function readGridTemplate(container: HTMLElement): string {
  for (const element of container.querySelectorAll<HTMLElement>("[style]")) {
    if (element.style.gridTemplateColumns) {
      return element.style.gridTemplateColumns;
    }
  }
  throw new Error("no element carried a grid-template-columns track list");
}

function createDataTransfer() {
  const store = new Map<string, string>();
  return {
    dropEffect: "",
    effectAllowed: "",
    types: [] as string[],
    setData(type: string, value: string) {
      store.set(type, value);
      this.types.push(type);
    },
    getData(type: string) {
      return store.get(type) ?? "";
    },
  };
}

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

pinSessionFixtureClock();

describe("SessionsListSurfaceV2 host seams", () => {
  it("links the session name at the host's href, and renders plain text without the seam", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { unmount } = renderWithNav(
      <SessionsListSurfaceV2
        controlledView={controlled(["status"])}
        getSessionHref={(row) => `/sessions/${row.id}`}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(screen.getByRole("link", { name: SESSION_NAME })).toHaveAttribute(
      "href",
      "/sessions/ses-1"
    );
    unmount();

    renderWithNav(
      <SessionsListSurfaceV2
        controlledView={controlled(["status"])}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(screen.getByText(SESSION_NAME)).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: SESSION_NAME })
    ).not.toBeInTheDocument();
  }, 20_000);

  it("renders only the seam-required column whose seam the host supplied", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { container } = renderWithNav(
      <SessionsListSurfaceV2
        controlledView={controlled([
          "status",
          SESSIONS_PROJECTS_COLUMN_ID,
          SESSIONS_ISSUES_COLUMN_ID,
        ])}
        renderProjects={(row) => <span>{`project for ${row.id}`}</span>}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(
      container.querySelector(
        `[data-column-id="${SESSIONS_PROJECTS_COLUMN_ID}"]`
      )
    ).not.toBeNull();
    expect(screen.getByText("project for ses-1")).toBeInTheDocument();
    expect(
      container.querySelector(`[data-column-id="${SESSIONS_ISSUES_COLUMN_ID}"]`)
    ).toBeNull();
  }, 20_000);

  it("renders the host's column order, with the grid tracks in the same order", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { container } = renderWithNav(
      <SessionsListSurfaceV2
        columnOrder={["repo", "status"]}
        controlledView={controlled(["status", "repo"])}
        rows={ROWS}
        usage={undefined}
      />
    );

    const renderedIds = Array.from(
      container.querySelectorAll("[data-column-id]")
    ).map((element) => element.getAttribute("data-column-id"));

    expect(renderedIds.indexOf("repo")).toBeLessThan(
      renderedIds.indexOf("status")
    );
    expect(SESSIONS_DATA_COLUMN_ORDER.indexOf("status")).toBeLessThan(
      SESSIONS_DATA_COLUMN_ORDER.indexOf("repo")
    );

    const tracks = readGridTemplate(container);

    expect(tracks).toContain(specWidth("repo"));
    expect(tracks.indexOf(specWidth("repo"))).toBeLessThan(
      tracks.indexOf(specWidth("status"))
    );
  }, 20_000);

  it("reports a reorder merged back into the complete column order", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onColumnOrderChange = vi.fn();
    const { container } = renderWithNav(
      <SessionsListSurfaceV2
        columnOrder={["status", "repo"]}
        controlledView={controlled(["status", "repo"])}
        onColumnOrderChange={onColumnOrderChange}
        rows={ROWS}
        usage={undefined}
      />
    );

    const header = (columnId: string) => {
      const element = container.querySelector<HTMLElement>(
        `[role="columnheader"][data-column-id="${columnId}"]`
      );
      if (!element) {
        throw new Error(`no rendered header for "${columnId}"`);
      }
      return element;
    };
    expect(header("repo").getAttribute("draggable")).toBe("true");

    const dataTransfer = createDataTransfer();
    fireEvent.dragStart(header("repo"), { dataTransfer });
    fireEvent.drop(header("status"), { dataTransfer });

    expect(onColumnOrderChange).toHaveBeenCalledTimes(1);
    const reported = onColumnOrderChange.mock.calls[0][0] as string[];

    expect(reported.indexOf("repo")).toBeLessThan(reported.indexOf("status"));
    expect(new Set(reported)).toEqual(new Set(SESSIONS_DATA_COLUMN_ORDER));
  }, 20_000);

  it("preserves the host's order for the columns it is not reordering", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onColumnOrderChange = vi.fn();
    const canonicalTail = SESSIONS_DATA_COLUMN_ORDER.filter(
      (id) => id !== "status" && id !== "repo"
    );
    const savedTail = [
      canonicalTail[1],
      canonicalTail[0],
      ...canonicalTail.slice(2),
    ].filter((id): id is string => id !== undefined);
    const savedOrder = ["status", "repo", ...savedTail];

    const { container } = renderWithNav(
      <SessionsListSurfaceV2
        columnOrder={savedOrder}
        controlledView={controlled(["status", "repo"])}
        onColumnOrderChange={onColumnOrderChange}
        rows={ROWS}
        usage={undefined}
      />
    );

    const header = (columnId: string) => {
      const element = container.querySelector<HTMLElement>(
        `[role="columnheader"][data-column-id="${columnId}"]`
      );
      if (!element) {
        throw new Error(`no rendered header for "${columnId}"`);
      }
      return element;
    };
    const dataTransfer = createDataTransfer();
    fireEvent.dragStart(header("repo"), { dataTransfer });
    fireEvent.drop(header("status"), { dataTransfer });

    const reported = onColumnOrderChange.mock.calls[0][0] as string[];
    expect(reported.indexOf("repo")).toBeLessThan(reported.indexOf("status"));
    const reportedTail = reported.filter(
      (id) => id !== "status" && id !== "repo"
    );
    expect(reportedTail).toEqual(savedTail);
    expect(savedTail).not.toEqual(canonicalTail);
  }, 20_000);

  it("leaves the headers static when no change handler is wired", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { container } = renderWithNav(
      <SessionsListSurfaceV2
        columnOrder={["status", "repo"]}
        controlledView={controlled(["status", "repo"])}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(
      container
        .querySelector('[role="columnheader"][data-column-id="repo"]')
        ?.getAttribute("draggable")
    ).toBe("false");
    fireEvent.click(
      screen.getByRole("button", { name: "Repository column options" })
    );
    expect(screen.queryByText("Move column")).not.toBeInTheDocument();
  }, 20_000);
});

describe("SessionsListSurfaceV2 cell values", () => {
  it("renders the row's last-activity value rather than the no-value glyph", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { container } = renderWithNav(
      <SessionsListSurfaceV2
        controlledView={controlled(["lastActivity"])}
        rows={ROWS}
        usage={undefined}
      />
    );

    const cell = container.querySelector(
      '[role="gridcell"][data-column-id="lastActivity"]'
    );

    expect(cell).toHaveTextContent(LAST_ACTIVITY_LABEL);
    expect(cell?.textContent).not.toBe("—");
  }, 20_000);
});
