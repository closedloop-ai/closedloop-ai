import { BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY } from "@repo/api/src/types/branches-list-column-controls-flag";
import { Priority } from "@repo/api/src/types/common";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { isGridChromeRowId } from "@repo/design-system/lib/grid-table-v2-chrome-rows";
import {
  PRIORITY_LABEL_NONE,
  PRIORITY_LABELS,
} from "@repo/design-system/lib/priority-order";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openFilterFields } from "../../../shared/test-fixtures/toolbar-popover";
import { stubResponsiveNarrowViewport } from "../../../test/mocks/responsive-narrow-viewport";
import {
  BRANCH_NAME_COLUMN_ID,
  BRANCH_PRIORITY_COLUMN_ID,
  branchColumnLabel,
} from "../../lib/branch-column-view-model";
import { type BranchRow, BranchRowStatus } from "../../lib/branch-row";
import { BranchesListSurfaceV2 } from "../branches-list-surface-v2";
import { branchesListSurfaceV2SummaryPropsFixture } from "./branches-list-surface-v2-props.fixtures";
import { branchesToolbarPropsFixture } from "./branches-toolbar-props.fixtures";

const ROWS: BranchRow[] = [
  branchFixture({
    id: "a",
    branchName: "feature/a",
    owner: "Alex Rivera",
    repo: "acme/web",
  }),
  branchFixture({
    id: "b",
    branchName: "feature/b",
    owner: "Blake Chen",
    repo: "acme/api",
    status: BranchRowStatus.Merged,
  }),
  branchFixture({
    id: "c",
    branchName: "feature/c",
    owner: "Alex Rivera",
    repo: "acme/api",
  }),
];

const RE_ACTIVE_STATUS_SORT = /^1\.\s*Status/;
const RE_REPOSITORY_HEADER = /^Repository/;
const RE_REPOSITORY_FACET = /repository/i;
const RE_COLLABORATORS_FACET = /collaborators/i;
const RE_LINKED_SESSIONS_FACET = /linked sessions/i;
const LEAD_COLUMN_LABEL = branchColumnLabel(BRANCH_NAME_COLUMN_ID);
const RE_LEAD_HEADER = new RegExp(`^${LEAD_COLUMN_LABEL}`);

const VISIBLE_COLUMNS = new Set([
  "owner",
  "status",
  "repo",
  "collaborators",
  "sessions",
  "tags",
]);

const PRIORITY_LABEL = branchColumnLabel(BRANCH_PRIORITY_COLUMN_ID);
const RE_PRIORITY_HEADER = new RegExp(`^${PRIORITY_LABEL}`);
const RE_PRIORITY_FACET = new RegExp(PRIORITY_LABEL, "i");
const COLLABORATORS_LABEL = branchColumnLabel("collaborators");
const RE_COLLABORATORS_HEADER = new RegExp(`^${COLLABORATORS_LABEL}`);
const GROUP_BUTTON_NAME = "Group";
const VISIBLE_COLUMNS_WITH_PRIORITY = new Set([
  ...VISIBLE_COLUMNS,
  BRANCH_PRIORITY_COLUMN_ID,
]);
const PRIORITY_BANDS = [
  PRIORITY_LABELS.URGENT,
  PRIORITY_LABELS.HIGH,
  PRIORITY_LABELS.LOW,
  PRIORITY_LABEL_NONE,
];
const BAND_NAMES = new Set<string>(PRIORITY_BANDS);
let restoreViewport: (() => void) | undefined;

afterEach(() => {
  restoreViewport?.();
  restoreViewport = undefined;
});

describe("with the column controls flag off", () => {
  it("keeps sorting available for the narrow list without enabling grouping", () => {
    renderSurface({ compact: true, flagOn: false });

    expect(screen.getByRole("button", { name: "View" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: GROUP_BUTTON_NAME })
    ).toBeNull();
  });
});

describe.each([false, true])(
  "measured toolbar placement with flag %s",
  (flagOn) => {
    it("offers Sort in the wide toolbar beside the sortable headers (ISS-13007)", () => {
      renderSurface({ flagOn });

      expect(
        screen.getByRole("button", { name: "Options" })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: RE_REPOSITORY_HEADER })
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Sort" })).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: GROUP_BUTTON_NAME }) !== null
      ).toBe(flagOn);
    });

    it("keeps Sort in the View menu below 768px and gates only Group", async () => {
      const user = userEvent.setup();
      renderSurface({ compact: true, flagOn });

      expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "View" }));
      expect(screen.getByText("Sorting", { exact: true })).toBeInTheDocument();
      expect(screen.queryByText("Grouping", { exact: true }) !== null).toBe(
        flagOn
      );
    });
  }
);

describe("narrow viewport with data columns selected (ISS-14200)", () => {
  it("keeps every selected column in the grid instead of projecting to Name", () => {
    renderSurface({ compact: true, flagOn: false });

    const colCount = Number(
      screen.getByRole("grid").getAttribute("aria-colcount")
    );
    expect(colCount).toBeGreaterThan(1);
    expect(screen.getAllByRole("columnheader").length).toBeGreaterThan(1);
  });
});

describe("the Sort menu", () => {
  it("offers the declared sortable columns and withholds the rest", async () => {
    const user = userEvent.setup();
    renderSurface({ compact: true, flagOn: true });

    await openCompactSortOptions(user);

    expect(
      await withinSortSubmenu().findByRole("menuitem", { name: "Repository" })
    ).toBeInTheDocument();
    expect(
      withinSortSubmenu().getByRole("menuitem", { name: "Linked sessions" })
    ).toBeInTheDocument();
    expect(
      withinSortSubmenu().queryByRole("menuitem", { name: COLLABORATORS_LABEL })
    ).toBeNull();
    expect(
      withinSortSubmenu().queryByRole("menuitem", {
        name: branchColumnLabel("tags"),
      })
    ).toBeNull();
  });

  it("asks the host for the wire sort key behind the column picked", async () => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    renderSurface({ compact: true, flagOn: true, onSort });

    await openCompactSortOptions(user);
    await user.click(
      await withinSortSubmenu().findByRole("menuitem", { name: "Status" })
    );

    expect(onSort).toHaveBeenCalledWith("status", "asc");
  });

  it("restores the default ordering when the sort is cleared", async () => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    renderSurface({
      compact: true,
      flagOn: true,
      onSort,
      sortBy: "status",
      sortDir: "asc",
    });

    await user.click(screen.getByRole("button", { name: "View" }));
    await user.hover(
      screen.getByRole("menuitem", { name: RE_ACTIVE_STATUS_SORT })
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Remove sort" })
    );

    expect(onSort).toHaveBeenCalledWith("lastActivity", "desc");
  });
});

describe("the Group menu", () => {
  it("offers exactly the declared grouping dimensions", async () => {
    const user = userEvent.setup();
    renderSurface({ flagOn: true });

    await user.click(screen.getByRole("button", { name: GROUP_BUTTON_NAME }));
    await user.click(
      screen.getByRole("combobox", { name: "Primary grouping field" })
    );

    expect(
      await screen.findByRole("option", { name: "Owner" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Author" })).toBeNull();
    expect(
      screen.getByRole("option", { name: "Repository" })
    ).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Status" })).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "PR / review state" })
    ).toBeNull();
    expect(screen.queryByRole("option", { name: "Changes" })).toBeNull();
  });

  it.each([
    ["Owner", ["Alex Rivera", "Blake Chen"]],
    ["Repository", ["web", "api"]],
    ["Status", ["Open", "Merged"]],
  ])("partitions the rows when grouped by %s", async (dimension, bands) => {
    renderSurface({ flagOn: true });

    await selectPrimaryGrouping(dimension);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Groups: 1" })).toBeTruthy()
    );
    for (const band of bands) {
      expect(
        screen.getByRole("button", { expanded: true, name: band })
      ).toBeInTheDocument();
    }
    expect(dataRowCount()).toBe(ROWS.length);
  });

  it("offers Owner, not Author, as a subgroup (ISS-13868)", async () => {
    const user = userEvent.setup();
    renderSurface({ flagOn: true });

    await selectPrimaryGrouping("Repository");
    await user.click(
      await screen.findByRole("button", { name: "Add subgroup" })
    );

    expect(
      await screen.findByRole("menuitem", { name: "Owner" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Author" })).toBeNull();
  });

  it.each([false, true])(
    "offers Priority as a grouping dimension only when the host opts in (%s)",
    async (optIn) => {
      const user = userEvent.setup();
      renderSurface({ flagOn: true, includePriorityColumn: optIn });

      await user.click(screen.getByRole("button", { name: GROUP_BUTTON_NAME }));
      await user.click(
        screen.getByRole("combobox", { name: "Primary grouping field" })
      );

      await screen.findByRole("option", { name: "Repository" });
      expect(
        screen.queryByRole("option", { name: PRIORITY_LABEL }) !== null
      ).toBe(optIn);
    }
  );

  it("bands the rows by Priority in rank order (ISS-13913)", async () => {
    const rows = [
      branchFixture({ id: "a", priority: Priority.Low }),
      branchFixture({ id: "b", priority: null }),
      branchFixture({ id: "c", priority: Priority.High }),
      branchFixture({ id: "d", priority: Priority.Urgent }),
    ];
    renderSurface({
      allRows: rows,
      flagOn: true,
      includePriorityColumn: true,
      items: rows,
    });

    await selectPrimaryGrouping(PRIORITY_LABEL);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Groups: 1" })).toBeTruthy()
    );
    fireEvent.click(
      screen.getByRole("combobox", { name: "Primary group order" })
    );
    fireEvent.click(await screen.findByRole("option", { name: "Ascending" }));

    await waitFor(() => expect(bandToggleNames()).toEqual(PRIORITY_BANDS));
    expect(dataRowCount()).toBe(rows.length);
  });

  it("offers Priority as a subgroup (ISS-13913)", async () => {
    const user = userEvent.setup();
    renderSurface({ flagOn: true, includePriorityColumn: true });

    await selectPrimaryGrouping("Repository");
    await user.click(
      await screen.findByRole("button", { name: "Add subgroup" })
    );

    expect(
      await screen.findByRole("menuitem", { name: PRIORITY_LABEL })
    ).toBeInTheDocument();
  });

  it("selects the accessible Status dimension by keyboard", async () => {
    const user = userEvent.setup();
    renderSurface({ flagOn: true });

    await user.click(screen.getByRole("button", { name: GROUP_BUTTON_NAME }));
    screen.getByRole("combobox", { name: "Primary grouping field" }).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("option", { name: "Status" })).toBeVisible();
    await user.keyboard("{ArrowDown}{Enter}");

    expect(
      await screen.findByRole("button", { expanded: true, name: "Open" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { expanded: true, name: "Merged" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { expanded: true, name: "Alex Rivera" })
    ).toBeNull();
  });
});

describe("the repository bands", () => {
  it("names a band from the corpus the cells read, not the page in hand", async () => {
    const page = [branchFixture({ id: "a", repo: "acme/web" })];
    const corpus = [...page, branchFixture({ id: "z", repo: "other/web" })];
    renderSurface({ allRows: corpus, flagOn: true, items: page });

    await selectPrimaryGrouping("Repository");

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Groups: 1" })).toBeTruthy()
    );
    expect(
      screen.getByRole("button", { expanded: true, name: "acme/web" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { expanded: true, name: "web" })).toBe(
      null
    );
  });
});

describe("the group level's options", () => {
  it("withholds the empty-group action the resolver cannot honour", async () => {
    renderSurface({ flagOn: true });

    await selectPrimaryGrouping("Owner");

    expect(
      await screen.findByRole("combobox", { name: "Primary group order" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Primary group options" })
    ).toBe(null);
  });
});

describe("the column headers", () => {
  it("makes a declared-sortable header clickable and leaves the rest inert", () => {
    renderSurface({ flagOn: false });

    expect(
      screen.getByRole("button", { name: RE_REPOSITORY_HEADER })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: RE_COLLABORATORS_HEADER })
    ).toBeNull();
    expect(screen.getByText("Collaborators")).toBeInTheDocument();
  });

  it("orders the lead header by the key its view-model entry declares", async () => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    renderSurface({ flagOn: false, onSort });

    await user.click(screen.getByRole("button", { name: RE_LEAD_HEADER }));

    expect(onSort.mock.calls[0]?.[0]).toBe(BRANCH_NAME_COLUMN_ID);
  });
});

describe("the filter popover", () => {
  it("offers the facets the columns declare and none they do not", async () => {
    const user = userEvent.setup();
    renderSurface({ flagOn: true });

    await openFilterFields(user, LIST_TOOLBAR_FILTER_LABEL);

    expect(
      await screen.findByRole("menuitem", { name: RE_REPOSITORY_FACET })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: RE_COLLABORATORS_FACET })
    ).toBe(null);
    expect(
      screen.queryByRole("menuitem", { name: RE_LINKED_SESSIONS_FACET })
    ).toBe(null);
  });
});

describe("the Priority column", () => {
  it.each([false, true])(
    "is offered nowhere on a mount that does not opt in (column controls %s)",
    async (flagOn) => {
      const user = userEvent.setup();
      renderSurface({ flagOn, visibleColumns: VISIBLE_COLUMNS_WITH_PRIORITY });

      expect(screen.queryByText(PRIORITY_LABEL)).toBeNull();
      expect(await priorityMenuEntries(user)).toEqual({
        columnsPickerRow: false,
        filterFacet: false,
      });
      cleanup();
      renderSurface({
        compact: true,
        flagOn,
        visibleColumns: VISIBLE_COLUMNS_WITH_PRIORITY,
      });
      await openCompactSortOptions(user);
      expect(
        withinSortSubmenu().queryByRole("menuitem", { name: PRIORITY_LABEL })
      ).toBeNull();
    }
  );

  it("is offered everywhere once the host opts in", async () => {
    const user = userEvent.setup();
    renderSurface({
      flagOn: true,
      includePriorityColumn: true,
      visibleColumns: VISIBLE_COLUMNS_WITH_PRIORITY,
    });

    expect(
      screen.getByRole("button", { name: RE_PRIORITY_HEADER })
    ).toBeInTheDocument();
    expect(await priorityMenuEntries(user)).toEqual({
      columnsPickerRow: true,
      filterFacet: true,
    });
    cleanup();
    renderSurface({
      compact: true,
      flagOn: true,
      includePriorityColumn: true,
      visibleColumns: VISIBLE_COLUMNS_WITH_PRIORITY,
    });
    await openCompactSortOptions(user);
    expect(
      withinSortSubmenu().getByRole("menuitem", { name: PRIORITY_LABEL })
    ).toBeInTheDocument();
  });
});

async function priorityMenuEntries(
  user: ReturnType<typeof userEvent.setup>
): Promise<Record<string, boolean>> {
  const entries: Record<string, boolean> = {};
  await user.click(screen.getAllByRole("button", { name: "Options" })[0]!);
  await screen.findByRole("menuitem", { name: RE_REPOSITORY_HEADER });
  entries.columnsPickerRow =
    screen.queryByRole("menuitem", { name: PRIORITY_LABEL }) !== null;
  await user.keyboard("{Escape}");

  await openFilterFields(user, LIST_TOOLBAR_FILTER_LABEL);
  await screen.findByRole("menuitem", { name: RE_REPOSITORY_FACET });
  entries.filterFacet =
    screen.queryByRole("menuitem", { name: RE_PRIORITY_FACET }) !== null;
  await user.keyboard("{Escape}");
  await user.keyboard("{Escape}");

  return entries;
}

async function selectPrimaryGrouping(dimension: string): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: GROUP_BUTTON_NAME }));
  fireEvent.click(
    screen.getByRole("combobox", { name: "Primary grouping field" })
  );
  fireEvent.click(await screen.findByRole("option", { name: dimension }));
}

async function openCompactSortOptions(
  user: ReturnType<typeof userEvent.setup>
): Promise<void> {
  await user.click(screen.getByRole("button", { name: "View" }));
  await user.click(await screen.findByRole("menuitem", { name: "Add sort" }));
}

function withinSortSubmenu() {
  const content = document.querySelector(
    '[data-slot="dropdown-menu-sub-content"]'
  );
  if (!content) {
    throw new Error("The compact Sort submenu did not open");
  }
  return within(content as HTMLElement);
}

function renderSurface({
  allRows = ROWS,
  compact = false,
  flagOn,
  includePriorityColumn,
  items = ROWS,
  onSort = () => undefined,
  sortBy = "lastActivity",
  sortDir = "desc",
  visibleColumns = VISIBLE_COLUMNS,
}: {
  allRows?: BranchRow[];
  compact?: boolean;
  flagOn: boolean;
  includePriorityColumn?: boolean;
  items?: BranchRow[];
  onSort?: (column: string, direction: "asc" | "desc") => void;
  sortBy?: string;
  sortDir?: "asc" | "desc";
  visibleColumns?: Set<string>;
}) {
  if (compact) {
    restoreViewport?.();
    restoreViewport = stubResponsiveNarrowViewport(true).restore;
  }
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: flagOn ? [BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY] : [],
      })}
    >
      <BranchesListSurfaceV2
        allRows={allRows}
        hasActiveFilters={false}
        hasWindow={false}
        includePriorityColumn={includePriorityColumn}
        isError={false}
        isPending={false}
        isPlaceholderData={false}
        items={items}
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        onRetry={() => undefined}
        onShowAllTime={() => undefined}
        onSort={onSort}
        page={0}
        pageSize={25}
        sortBy={sortBy}
        sortDir={sortDir}
        {...branchesListSurfaceV2SummaryPropsFixture()}
        toolbar={branchesToolbarPropsFixture({
          rows: allRows,
          visibleColumns,
        })}
        total={allRows.length}
        totalPages={1}
        visibleColumns={visibleColumns}
      />
    </FeatureFlagAdapterProvider>
  );
}

function branchFixture(over: Partial<BranchRow>): BranchRow {
  return {
    id: "id",
    branchName: "feature/x",
    baseBranch: "main",
    repo: "acme/web",
    owner: "Alex Rivera",
    status: BranchRowStatus.Open,
    prNumber: null,
    prTitle: null,
    prUrl: null,
    prState: null,
    checksPassed: null,
    checksTotal: null,
    checksStatus: null,
    behind: null,
    ahead: null,
    additions: null,
    deletions: null,
    sessionCount: 0,
    commentCount: null,
    lastActivityLabel: "2h ago",
    lastActivityAt: "2026-08-20T00:00:00.000Z",
    ...over,
  };
}

function bandToggleNames(): string[] {
  return screen
    .getAllByRole("button", { expanded: true })
    .map((button) => button.textContent?.trim() ?? "")
    .filter((name) => BAND_NAMES.has(name));
}

function dataRowCount(): number {
  return [
    ...document.querySelectorAll<HTMLElement>("[data-grid-row-id]"),
  ].filter((row) => !isGridChromeRowId(row.dataset.gridRowId ?? "")).length;
}
