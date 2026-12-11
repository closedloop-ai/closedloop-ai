import { BranchDataState } from "@repo/api/src/types/branch";
import { Surface } from "@repo/api/src/types/surface-analytics";
import { BRANCHES_LIST_LOADING_LABEL } from "@repo/app/branches/lib/branches-list-loading-labels";
import { moveToProjectBulkCommand } from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { MATCHING_TOTAL_CAPTION } from "@repo/app/shared/lib/matching-total";
import { ROW_ACTIONS_COLUMN_ID } from "@repo/design-system/components/ui/grid-table";
import { TableBulkActionUndo } from "@repo/design-system/components/ui/table-bulk-actions";
import {
  EMPTY_TABLE_GROUPING,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { GridInteractionState } from "@repo/design-system/lib/grid-interaction-contract";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SurfaceAnalyticsProvider } from "../../../shared/observability/surface-analytics-context";
import { type BranchRow, DEFAULT_BRANCH_FILTERS } from "../../lib/branch-row";
import { BRANCHES_HEADLINE_CARD_LABEL } from "../../lib/branches-summary-card-ids";
import { BranchesListSurfaceV2 } from "../branches-list-surface-v2";
import { BRANCH_ROW_A, BRANCH_ROW_B } from "./branches-list-rows.fixtures";
import { branchesListSurfaceV2SummaryPropsFixture } from "./branches-list-surface-v2-props.fixtures";
import { branchesToolbarPropsFixture } from "./branches-toolbar-props.fixtures";

const RE_OWNER_HEADER = /owner/i;
const RE_NAME_HEADER = /name/i;
const RETIRED_COLUMN_ID = "commentCount";
const LEADING_COLUMN_ID = "__leading__";
const _JUSTIFY_END_CLASS = "justify-end";
const _DESCENDANT_VALUE_CLASS = "tabular-nums";
const BRANCH_DATA_COLUMN_IDS = [
  "owner",
  "priority",
  "collaborators",
  "sessions",
  "changes",
  "status",
  "pr",
  "lastActivity",
  "repo",
  "tags",
];
const STICKY_CLASS = "sticky";
const LEFT_EDGE_CLASS = "left-0";
const OPAQUE_SURFACE_CLASS = "bg-[var(--grid-table-surface,var(--background))]";

const ROW_A = BRANCH_ROW_A;
const ROW_B = BRANCH_ROW_B;

const BULK_ACTIONS = [
  {
    icon: null,
    id: "test-action",
    kind: "command" as const,
    label: "Archive",
    onSelect: () => undefined,
    undo: TableBulkActionUndo.NotImplemented,
  },
];

describe("BranchesListSurfaceV2", () => {
  it("renders flat continuation loading on the Branches grid's own tracks", () => {
    renderSurface({
      visibleColumns: new Set(["owner", "status"]),
      continuation: {
        batchColumns: [],
        hasData: true,
        hasMore: true,
        isError: false,
        isFetching: true,
        isFetchingNextPage: true,
        isLoading: false,
        loadedVersion: 1,
        loadingLabel: BRANCHES_LIST_LOADING_LABEL,
        loadMore: () => undefined,
        queryIdentity: ["branches"],
        refetch: () => undefined,
        restoreKey: null,
        rows: [ROW_A, ROW_B],
        total: 3,
      },
    });

    const grid = screen.getByRole("grid");
    const label = screen.getByText(BRANCHES_LIST_LOADING_LABEL);
    expect(grid).toContainElement(label);
    const loadingRow = grid.querySelector<HTMLElement>(
      "[data-paged-list-loading-row]"
    );
    const dataRow = grid.querySelector<HTMLElement>(
      `[data-grid-row-id="${ROW_A.id}"]`
    );
    expect(dataRow?.style.gridTemplateColumns).toBeTruthy();
    expect(loadingRow?.style.gridTemplateColumns).toBe(
      dataRow?.style.gridTemplateColumns
    );
    expect(loadingRow?.children).toHaveLength(3);
  });

  it.each([
    [3, "3 comments"],
    [0, "No comments"],
    [null, "comments unavailable"],
  ] as const)(
    "renders Comments distinctly for %s (ISS-12661)",
    (count, label) => {
      const { container } = renderSurface({
        items: [{ ...ROW_A, commentCount: count }],
        visibleColumns: new Set(["comments"]),
      });
      expect(
        screen.getByRole("columnheader", { name: "Comments" })
      ).toBeVisible();
      const cell = container.querySelector(
        '[data-column-id="comments"][role="gridcell"]'
      );
      expect(cell).not.toBeNull();
      expect(within(cell as HTMLElement).getByText(label)).toBeInTheDocument();
    }
  );

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps hidden columns in their canonical slots when reordering the visible subset", () => {
    const emitted: string[][] = [];

    const { container } = renderSurface({
      onColumnOrderChange: (order) => emitted.push(order),
      visibleColumns: new Set([
        "owner",
        "sessions",
        "changes",
        "status",
        "repo",
      ]),
    });

    const dataTransfer = createDataTransfer();
    fireEvent.dragStart(header(container, "sessions"), { dataTransfer });
    fireEvent.drop(header(container, "owner"), { dataTransfer });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toContain("collaborators");
    expect(emitted[0]).not.toContain("priority");
    expect(emitted[0].indexOf("collaborators")).toBe(1);
    expect(emitted[0].indexOf("sessions")).toBeLessThan(
      emitted[0].indexOf("owner")
    );
  });

  it("drops a persisted order id the registry never had", () => {
    const emitted: string[][] = [];

    const { container } = renderSurface({
      columnOrder: [RETIRED_COLUMN_ID, ...BRANCH_DATA_COLUMN_IDS],
      enabledFlags: [],
      onColumnOrderChange: (order) => emitted.push(order),
    });
    dragColumnOnto(container, "sessions", "owner");

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).not.toContain(RETIRED_COLUMN_ID);
    expect(emitted[0]).toContain("sessions");
  });

  it("opens the enhanced adapter's row menu", () => {
    const assigned = renderSurface({});
    expect(gridHeader(assigned.container)).not.toBeNull();
    // ISS-14491 ("Drop it"): the menu opens on a right-click, with no column.
    expect(headerColumnIds(assigned.container)).not.toContain(
      ROW_ACTIONS_COLUMN_ID
    );
    expect(openFirstRowMenu(assigned.container)).not.toBeNull();
    expect(
      screen.getByRole("menuitem", { name: "Copy branch name" })
    ).toBeInTheDocument();
  });

  it("enables the enhanced adapter for disconnected readers", () => {
    const disconnectedStallCta = {
      signals: {
        hasAccount: true,
        isGitHubConnected: false,
      },
    };
    const assigned = renderSurface({
      stallCta: disconnectedStallCta,
    });
    expect(gridHeader(assigned.container)).not.toBeNull();
    expect(openFirstRowMenu(assigned.container)).not.toBeNull();
  });

  it("enables the enhanced adapter without an integration-status signal", () => {
    const unresolved = renderSurface({
      stallCta: {
        signals: {
          hasAccount: true,
          isGitHubConnected: true,
        },
      },
    });

    expect(gridHeader(unresolved.container)).not.toBeNull();
    expect(openFirstRowMenu(unresolved.container)).not.toBeNull();
  });

  it("keeps the adapter active while reporting partial hydration and parity", () => {
    const hydration = renderSurface({
      items: [{ ...ROW_A, dataState: BranchDataState.AwaitingSync }, ROW_B],
    });
    expect(gridHeader(hydration.container)).not.toBeNull();
    hydration.unmount();

    const parity = renderSurface({
      hasCompletePopulation: true,
      total: 3,
    });
    expect(gridHeader(parity.container)).not.toBeNull();
  });

  it("applies persisted column widths to the v2 grid tracks", () => {
    renderSurface({
      columnWidths: { owner: 240 },
      onColumnWidthChange: () => undefined,
    });

    const ownerHeader = screen.getByRole("columnheader", {
      name: RE_OWNER_HEADER,
    });
    const headerRow = ownerHeader.closest("div.grid");

    expect(headerRow).not.toBeNull();
    expect(headerRow?.getAttribute("style")).toContain("240px");
  });

  it("pins the Name column through the shared pinned-column flag", () => {
    renderSurface({
      enabledFlags: [],
    });

    expect(
      screen.getByRole("columnheader", { name: RE_NAME_HEADER })
    ).toHaveClass(STICKY_CLASS, LEFT_EDGE_CLASS, OPAQUE_SURFACE_CLASS);
    expect(leadBodyCell()).toHaveClass(
      STICKY_CLASS,
      LEFT_EDGE_CLASS,
      OPAQUE_SURFACE_CLASS
    );
  });

  it("ISS-14200 keeps every selected column header at a narrow viewport", () => {
    stubNarrowViewport();

    renderSurface({});

    expect(screen.getAllByRole("columnheader").length).toBeGreaterThan(1);
    expect(
      screen.getByRole("columnheader", { name: RE_OWNER_HEADER })
    ).toBeVisible();
  });

  it("keeps Ctrl+A row selection without a narrow header checkbox", () => {
    stubNarrowViewport();

    renderSurface({
      bulkActions: BULK_ACTIONS,
    });

    expect(screen.queryByRole("checkbox", { name: "Select all" })).toBeNull();
    const renderedCell = document.querySelector<HTMLElement>(
      `[data-grid-row-id="${ROW_A.id}"] [data-grid-cell]`
    );
    if (!renderedCell) {
      throw new Error("rendered Branch cell not found");
    }
    fireEvent.keyDown(renderedCell, { ctrlKey: true, key: "a" });

    const selectedRows = document.querySelectorAll(
      '[data-grid-row][aria-selected="true"]'
    );
    expect(selectedRows).toHaveLength(2);
  });

  it.each(["pointer", "keyboard"])(
    "ISS-12670 shares the selected Branches move command with the %s row menu",
    (opener) => {
      const move = vi.fn();
      const action = moveToProjectBulkCommand(
        ArtifactBulkAction.ChangeProject,
        move
      );
      const { container } = renderSurface({ bulkActions: [action] });
      const anchor = container.querySelector<HTMLElement>(
        `[data-grid-row-id="${ROW_A.id}"] [data-grid-cell]`
      );
      if (!anchor) {
        throw new Error("Missing the first Branch grid cell");
      }
      fireEvent.keyDown(anchor, { ctrlKey: true, key: "a" });
      expect(screen.getByRole("button", { name: action.label })).toBeVisible();
      if (opener === "keyboard") {
        fireEvent.keyDown(anchor, { key: "F10", shiftKey: true });
      } else {
        fireEvent.contextMenu(anchor);
      }
      fireEvent.click(screen.getByRole("menuitem", { name: action.label }));
      expect(move).toHaveBeenCalledExactlyOnceWith(
        [ROW_A.id, ROW_B.id],
        expect.objectContaining({ clear: expect.any(Function) })
      );
    }
  );

  it("states the range from the page index its own pager is counting from", () => {
    renderSurface({ page: 1, pageSize: 25, total: 27, totalPages: 2 });

    expect(screen.getByRole("status")).toHaveTextContent("26–27 of 27");
  });

  it.each([false, true])(
    "AC-1 AC-3 AC-5 AC-8 retains Branches page 10 through pending, failure and retry, grouped=%s",
    (grouped) => {
      const visibleColumns = new Set(["owner", "sessions", "status"]);
      const renderPage = ({
        isError = false,
        isPending,
        isPlaceholderData = isPending,
        nameFilter,
        page,
        total,
        totalPages,
      }: {
        isError?: boolean;
        isPending: boolean;
        isPlaceholderData?: boolean;
        nameFilter?: string;
        page: number;
        total: number;
        totalPages: number;
      }) => (
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
        >
          <SurfaceAnalyticsProvider capture={vi.fn()} surface={Surface.Web}>
            <BranchesListSurfaceV2
              allRows={[ROW_A, ROW_B]}
              grouping={
                grouped
                  ? {
                      ...EMPTY_TABLE_GROUPING,
                      primary: {
                        fieldId: "status",
                        order: TableGroupOrder.Ascending,
                        showEmptyGroups: false,
                      },
                    }
                  : EMPTY_TABLE_GROUPING
              }
              hasActiveFilters={false}
              hasWindow={true}
              isError={isError}
              isPending={isPending}
              isPlaceholderData={isPlaceholderData}
              items={isPending || isError ? [] : [ROW_A, ROW_B]}
              onPageChange={() => undefined}
              onPageSizeChange={() => undefined}
              onRetry={() => undefined}
              onShowAllTime={() => undefined}
              onSort={() => undefined}
              page={page}
              pageSize={25}
              sortBy="lastActivity"
              sortDir="desc"
              {...branchesListSurfaceV2SummaryPropsFixture()}
              toolbar={branchesToolbarPropsFixture({
                filters: {
                  ...DEFAULT_BRANCH_FILTERS,
                  names: nameFilter ? [nameFilter] : [],
                },
                rows: isPending || isError ? [] : [ROW_A, ROW_B],
                visibleColumns,
              })}
              total={total}
              totalPages={totalPages}
              visibleColumns={visibleColumns}
            />
          </SurfaceAnalyticsProvider>
        </FeatureFlagAdapterProvider>
      );
      const { rerender } = render(
        renderPage({ isPending: false, page: 0, total: 245, totalPages: 10 })
      );
      const lastPage = screen.getByRole("link", { name: "10" });
      lastPage.focus();

      rerender(
        renderPage({ isPending: true, page: 1, total: 0, totalPages: 1 })
      );

      expect(screen.getByRole("link", { name: "10" })).toBe(lastPage);
      expect(lastPage).toHaveFocus();
      expect(lastPage).toHaveAttribute("aria-disabled", "true");

      rerender(
        renderPage({
          isError: true,
          isPending: false,
          page: 1,
          total: 0,
          totalPages: 1,
        })
      );
      expect(
        screen.queryByRole("link", { name: "10" })
      ).not.toBeInTheDocument();

      rerender(
        renderPage({
          isPending: true,
          isPlaceholderData: false,
          page: 1,
          total: 0,
          totalPages: 1,
        })
      );
      expect(screen.getByRole("link", { name: "10" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "10" })).toHaveAttribute(
        "aria-disabled",
        "true"
      );

      rerender(
        renderPage({
          isPending: true,
          nameFilter: "other cohort",
          page: 0,
          total: 0,
          totalPages: 1,
        })
      );
      expect(
        screen.queryByRole("link", { name: "10" })
      ).not.toBeInTheDocument();
    }
  );

  it("states no range while a placeholder page stands in for the one the index names", () => {
    renderSurface({
      isPlaceholderData: true,
      page: 1,
      pageSize: 25,
      total: 27,
      totalPages: 2,
    });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("joins the shared header roving contract unconditionally", () => {
    const { container } = renderSurface();

    expect(
      container.querySelector('[data-grid-row-id="__grid-chrome__header"]')
    ).not.toBeNull();
    expect(columnHeaders().length).toBeGreaterThan(0);
    expect(
      columnHeaders().every((header) => header.hasAttribute("data-grid-cell"))
    ).toBe(true);
    expect(
      screen.getByRole("columnheader", { name: RE_OWNER_HEADER })
    ).toHaveAttribute("aria-sort");
  });

  it("keeps the rows-per-page footer mounted and disabled while placeholder data is withheld", () => {
    renderSurface({
      items: [],
      isPlaceholderData: true,
      pageSize: 50,
      total: 0,
      totalPages: 0,
    });

    expect(
      screen.getByRole("combobox", { name: "Rows per page" })
    ).toBeDisabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps the footer mounted for a positive-total page with no visible rows", () => {
    renderSurface({
      items: [],
      page: 2,
      total: 27,
      totalPages: 3,
    });

    expect(
      screen.getByRole("combobox", { name: "Rows per page" })
    ).toBeEnabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByText("No matching branches")).toBeInTheDocument();
    expect(screen.queryByText("No branches yet")).not.toBeInTheDocument();
  });

  it("names a failed read rather than a filtered empty when the page is narrowed to zero", () => {
    renderSurface({
      hasActiveFilters: true,
      isError: true,
      items: [],
      total: 0,
      totalPages: 0,
    });

    expect(screen.getByText("Couldn't load branches")).toBeInTheDocument();
    expect(screen.getByRole("alert").parentElement).toHaveClass("px-4");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.queryByText("No matching branches")).not.toBeInTheDocument();
    expect(screen.queryByText("No branches yet")).not.toBeInTheDocument();
  });

  it("keeps retained rows visible while the surface state reports a read error", () => {
    const { container } = renderSurface({
      hasCompletePopulation: true,
      isError: true,
      items: [ROW_A],
      total: 1,
      totalPages: 1,
    });

    expect(screen.getByText(ROW_A.branchName)).toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't load branches")
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(contractWrapper(container)).toHaveAttribute(
      "data-interaction-state",
      GridInteractionState.Error
    );
    expect(contractWrapper(container)).not.toHaveAttribute("aria-invalid");
  });

  it("marks retained placeholder rows as loading without inventing a settled state", () => {
    const { container } = renderSurface({
      isPlaceholderData: true,
    });

    expect(contractWrapper(container)).toHaveAttribute(
      "data-interaction-state",
      GridInteractionState.Loading
    );
    expect(contractWrapper(container)).toHaveAttribute("aria-busy", "true");
  });

  it("leaves the mastered state absent for settled rows", () => {
    const { container } = renderSurface({});

    expect(contractWrapper(container)).not.toHaveAttribute(
      "data-interaction-state"
    );
    expect(contractWrapper(container)).not.toHaveAttribute("aria-busy");
    expect(contractWrapper(container)).not.toHaveAttribute("aria-invalid");
  });

  it("names a facet-narrowed empty without claiming the org has no branches", () => {
    renderSurface({
      hasActiveFilters: true,
      items: [],
      total: 0,
      totalPages: 0,
    });

    expect(screen.getByText("No matching branches")).toBeInTheDocument();
    expect(screen.queryByText("No branches yet")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't load branches")
    ).not.toBeInTheDocument();
  });
});

describe("BranchesListSurfaceV2 matching total (ISS-14609)", () => {
  function headline(): HTMLElement | null {
    return screen
      .queryByText(BRANCHES_HEADLINE_CARD_LABEL)
      ?.closest("[data-slot='card']") as HTMLElement | null;
  }

  it("states the list read's own total, not the loaded rows", () => {
    renderSurface({ total: 87 });
    expect(headline()).toHaveTextContent("87");
    expect(headline()).toHaveTextContent(MATCHING_TOTAL_CAPTION);
  });

  it("withholds the total while the list read is a placeholder", () => {
    renderSurface({ isPlaceholderData: true, total: 87 });
    expect(headline()).not.toHaveTextContent("87");
  });
});

function renderSurface({
  bulkActions,
  columnOrder,
  columnWidths,
  continuation,
  enabledFlags = [],
  hasActiveFilters = false,
  hasCompletePopulation = false,
  isError = false,
  isPlaceholderData = false,
  items = [ROW_A, ROW_B],
  onColumnOrderChange,
  onColumnWidthChange,
  page = 0,
  pageSize = 25,
  stallCta = {
    signals: {
      hasAccount: true,
      isGitHubConnected: true,
    },
  },
  total = 2,
  totalPages = 1,
  visibleColumns = new Set([
    "owner",
    "collaborators",
    "sessions",
    "changes",
    "status",
    "pr",
    "lastActivity",
    "repo",
    "tags",
  ]),
}: {
  bulkActions?: ComponentProps<typeof BranchesListSurfaceV2>["bulkActions"];
  columnOrder?: readonly string[];
  columnWidths?: Readonly<Record<string, number>>;
  continuation?: ComponentProps<typeof BranchesListSurfaceV2>["continuation"];
  enabledFlags?: string[];
  hasActiveFilters?: boolean;
  hasCompletePopulation?: boolean;
  isError?: boolean;
  isPlaceholderData?: boolean;
  items?: BranchRow[];
  onColumnOrderChange?: (nextOrder: string[]) => void;
  onColumnWidthChange?: (columnId: string, widthPx: number) => void;
  page?: number;
  pageSize?: number;
  stallCta?: {
    signals: {
      hasAccount: boolean;
      isGitHubConnected: boolean;
    };
  };
  total?: number;
  totalPages?: number;
  visibleColumns?: Set<string>;
} = {}) {
  const capture = vi.fn();
  const result = render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: enabledFlags ?? [],
      })}
    >
      <SurfaceAnalyticsProvider capture={capture} surface={Surface.Web}>
        <BranchesListSurfaceV2
          allRows={items}
          bulkActions={bulkActions}
          columnOrder={columnOrder}
          columnWidths={columnWidths}
          continuation={continuation}
          hasActiveFilters={hasActiveFilters}
          hasCompletePopulation={hasCompletePopulation}
          hasWindow={false}
          isError={isError}
          isPending={false}
          isPlaceholderData={isPlaceholderData}
          items={items}
          onColumnOrderChange={onColumnOrderChange}
          onColumnWidthChange={onColumnWidthChange}
          onPageChange={() => undefined}
          onPageSizeChange={() => undefined}
          onRetry={() => undefined}
          onShowAllTime={() => undefined}
          onSort={() => undefined}
          page={page}
          pageSize={pageSize}
          sortBy="lastActivity"
          sortDir="desc"
          stallCta={stallCta}
          {...branchesListSurfaceV2SummaryPropsFixture()}
          toolbar={branchesToolbarPropsFixture({ rows: items, visibleColumns })}
          total={total}
          totalPages={totalPages}
          visibleColumns={visibleColumns}
        />
      </SurfaceAnalyticsProvider>
    </FeatureFlagAdapterProvider>
  );
  return { ...result, capture };
}

/** Right-clicks the first data row; the opened row menu, or `null`. */
function openFirstRowMenu(container: HTMLElement): HTMLElement | null {
  const row = container.querySelector(`[data-grid-row-id="${ROW_A.id}"]`);
  if (!row) {
    throw new Error("Missing a branch row to right-click");
  }
  fireEvent.contextMenu(row);
  return screen.queryByRole("menu");
}

function gridHeader(container: HTMLElement): Element | null {
  return container.querySelector('[data-grid-row-id="__grid-chrome__header"]');
}

function headerColumnIds(container: HTMLElement): string[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      '[role="columnheader"][data-column-id]'
    )
  )
    .map((element) => element.dataset.columnId ?? "")
    .filter((columnId) => columnId !== LEADING_COLUMN_ID);
}

function dragColumnOnto(
  container: HTMLElement,
  columnId: string,
  ontoColumnId: string
): void {
  const dataTransfer = createDataTransfer();
  fireEvent.dragStart(header(container, columnId), { dataTransfer });
  fireEvent.drop(header(container, ontoColumnId), { dataTransfer });
}

function header(container: HTMLElement, columnId: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(
    `[role="columnheader"][data-column-id="${columnId}"]`
  );
  if (!element) {
    throw new Error(`no rendered header for "${columnId}"`);
  }
  return element;
}

function createDataTransfer() {
  const values = new Map<string, string>();
  return {
    dropEffect: "",
    effectAllowed: "",
    types: [] as string[],
    getData(type: string) {
      return values.get(type) ?? "";
    },
    setData(type: string, value: string) {
      values.set(type, value);
      this.types.push(type);
    },
  };
}

function columnHeaders(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[role='columnheader']")
  );
}

function leadBodyCell(): HTMLElement {
  const cell = screen
    .getByText(ROW_A.branchName)
    .closest('[role="cell"], [role="gridcell"]');
  if (!(cell instanceof HTMLElement)) {
    throw new Error("branch name is not inside a table cell");
  }
  return cell;
}

function stubNarrowViewport() {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(
      (query: string): MediaQueryList => ({
        addEventListener: () => undefined,
        addListener: () => undefined,
        dispatchEvent: () => true,
        matches: true,
        media: query,
        onchange: null,
        removeEventListener: () => undefined,
        removeListener: () => undefined,
      })
    )
  );
}

function contractWrapper(container: HTMLElement): HTMLElement {
  const wrapper = container.querySelector<HTMLElement>(
    '[data-grid-interaction-contract="pointer-hover"]'
  );
  if (!wrapper) {
    throw new Error("pointer interaction contract is not rendered");
  }
  return wrapper;
}

import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
