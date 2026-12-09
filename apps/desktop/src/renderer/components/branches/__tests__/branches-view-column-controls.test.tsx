import { isGridChromeRowId } from "@closedloop-ai/design-system/lib/grid-table-v2-chrome-rows";
import {
  type BranchListResponse,
  type BranchUsageSummary,
  BranchViewerScope,
  type BranchRow as WireBranchRow,
} from "@repo/api/src/types/branch";
import {
  BranchListCapability,
  BranchListFacetAvailability,
} from "@repo/api/src/types/branch-list-contract";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import { BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY } from "@repo/api/src/types/branches-list-column-controls-flag";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import type {
  BranchesDataSource,
  BranchListOptions,
} from "@repo/app/branches/data-source/branches-data-source";
import {
  BRANCH_PRIORITY_COLUMN_ID,
  BRANCH_PROJECT_COLUMN_ID,
  BRANCH_TAGS_COLUMN_ID,
  branchColumnLabel,
} from "@repo/app/branches/lib/branch-column-view-model";
import { BRANCH_FILTER_PARAMS } from "@repo/app/branches/lib/branch-filter-params";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalBranchesDataSource } from "../../../shared-branches/local-branches-data-source";
import { renderView, wireRow } from "./test-helpers";

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};

Element.prototype.scrollIntoView ??= () => {};

const { beginSignInMock, openGitHubConnectMock, useDesktopAuthMock } =
  vi.hoisted(() => ({
    beginSignInMock: vi.fn(),
    openGitHubConnectMock: vi.fn(),
    useDesktopAuthMock: vi.fn(),
  }));
const { setSharedDateRangeMock } = vi.hoisted(() => ({
  setSharedDateRangeMock: vi.fn(),
}));

const { DEFAULT_VISIBLE_COLUMN_IDS } = vi.hoisted(() => ({
  DEFAULT_VISIBLE_COLUMN_IDS: [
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
    "project",
  ],
}));

vi.mock("@repo/app/branches/components/branches-summary-cards", () => ({
  BranchesSummaryCards: () => null,
}));
vi.mock("@repo/app/branches/hooks/use-branch-saved-views", () => ({
  useBranchSavedViewsStore: () => ({ isArrangementSettled: true }),
  useBranchSavedViews: () => ({
    activeViewId: null,
    isArrangementSettled: true,
    modified: false,
    onCreateView: vi.fn(),
    onDeleteView: vi.fn(),
    onRenameView: vi.fn(),
    onSelectView: vi.fn(),
    onUpdateView: vi.fn(),
    views: [],
  }),
}));
vi.mock("@repo/app/branches/data-source/branches-live-bridge", () => ({
  BranchesLiveBridge: () => null,
}));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));
vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: () => ({
    dateRange: "all",
    setDateRange: setSharedDateRangeMock,
  }),
}));

vi.mock("@repo/app/branches/hooks/use-branch-view-state", async (original) => {
  const { useCallback, useState } = await import("react");
  const { EMPTY_TABLE_GROUPING } = await import(
    "@closedloop-ai/design-system/components/ui/table-toolbar-model"
  );
  const { EMPTY_TABLE_COLLAPSED_GROUPS } = await import(
    "@repo/app/shared/lib/table-collapsed-groups"
  );
  return {
    ...(await original<
      typeof import("@repo/app/branches/hooks/use-branch-view-state")
    >()),
    useBranchViewState: () => {
      const [grouping, setGrouping] = useState(EMPTY_TABLE_GROUPING);
      const [collapsedGroups, setCollapsedGroups] = useState(
        EMPTY_TABLE_COLLAPSED_GROUPS
      );
      const [visibleColumns, setVisibleColumns] = useState(
        () => new Set(DEFAULT_VISIBLE_COLUMN_IDS)
      );
      const toggleColumn = useCallback((id: string) => {
        setVisibleColumns((previous) => {
          const next = new Set(previous);
          if (next.has(id)) {
            next.delete(id);
          } else {
            next.add(id);
          }
          return next;
        });
      }, []);
      const resetColumns = useCallback(() => {
        setVisibleColumns(new Set(DEFAULT_VISIBLE_COLUMN_IDS));
      }, []);
      return {
        applyArrangement: vi.fn(),
        collapsedGroups,
        columnOrder: [],
        dateRange: "all",
        grouping,
        isViewReady: true,
        resetColumns,
        resetView: resetColumns,
        setCollapsedGroups,
        setColumnOrder: vi.fn(),
        setDateRange: vi.fn(),
        setGrouping,
        setSort: vi.fn(),
        sortDir: "desc",
        sortKey: "lastActivity",
        toggleColumn,
        toggleSortDir: vi.fn(),
        visibleColumns,
      };
    },
  };
});

const GRID_ROW_SELECTOR = "[data-grid-row-id]";
const PRIORITY_LABEL = branchColumnLabel(BRANCH_PRIORITY_COLUMN_ID);
const PRIORITY_HEADER_SELECTOR = `[role="columnheader"][data-column-id="${BRANCH_PRIORITY_COLUMN_ID}"]`;
const RE_PRIORITY_FACET = new RegExp(PRIORITY_LABEL, "i");
const TAGS_LABEL = branchColumnLabel(BRANCH_TAGS_COLUMN_ID);
const TAGS_HEADER_SELECTOR = `[role="columnheader"][data-column-id="${BRANCH_TAGS_COLUMN_ID}"]`;
const RE_TAGS_FACET = new RegExp(TAGS_LABEL, "i");
const PROJECT_LABEL = branchColumnLabel(BRANCH_PROJECT_COLUMN_ID);
const PROJECT_HEADER_SELECTOR = `[role="columnheader"][data-column-id="${BRANCH_PROJECT_COLUMN_ID}"]`;
const RE_REPOSITORY_FACET = /repository/i;

const LINKED_TAG_ID = "tag-a";
const OPTIONS_TRIGGER = { name: "Options" } as const;
const FILTER_TRIGGER = { name: LIST_TOOLBAR_FILTER_LABEL } as const;
const REPOSITORY_ENTRY = { name: "Repository" } as const;
const GROUP_TRIGGER = { name: "Group" } as const;
const PRIMARY_GROUPING_FIELD = { name: "Primary grouping field" } as const;
const OWNER_DIMENSION = { name: "Owner" } as const;
const ONE_GROUPING_LEVEL = { name: "Groups: 1" } as const;
const ALEX = "Alex Rivera";
const BLAKE = "Blake Chen";

const ROWS: WireBranchRow[] = [
  {
    ...wireRow,
    id: "owner%2Frepo::feature-a",
    branchName: "feature/a",
    owner: ALEX,
    prNumber: 41,
    sessionIds: ["s1"],
  },
  {
    ...wireRow,
    id: "owner%2Frepo::feature-b",
    branchName: "feature/b",
    owner: BLAKE,
    prNumber: 42,
    sessionIds: ["s2"],
  },
];

const listMock =
  vi.fn<(filters: BranchListOptions) => Promise<BranchListResponse>>();
const dataSource: BranchesDataSource = {
  analytics: () => Promise.resolve(makeBranchAnalytics()),
  comments: () => new Promise<never>(() => undefined),
  detail: () => new Promise<never>(() => undefined),
  list: listMock,
  scope: "http",
  trace: () => Promise.resolve(unavailableBranchTraceResult()),
  usage: () => new Promise<BranchUsageSummary>(() => undefined),
};

beforeEach(() => {
  vi.clearAllMocks();
  beginSignInMock.mockResolvedValue({ ok: true });
  openGitHubConnectMock.mockResolvedValue({
    ok: true,
    url: "http://localhost:3000/api/integrations/github?returnTo=%2Fbranches",
  });
  useDesktopAuthMock.mockReturnValue({
    beginSignIn: beginSignInMock,
    state: {
      organizationId: "org-1",
      status: "authenticated",
      userId: "user-1",
    },
  });
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { openGitHubConnect: openGitHubConnectMock },
  });
  listMock.mockResolvedValue(makeServerListResult(ROWS));
});

describe("BranchesView column controls", () => {
  it("bands the desktop list by owner when the flag is on", async () => {
    renderView(dataSource, undefined, [BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY]);

    await waitFor(() => expect(renderedRowCount()).toBe(ROWS.length));

    fireEvent.click(screen.getByRole("button", GROUP_TRIGGER));
    fireEvent.click(screen.getByRole("combobox", PRIMARY_GROUPING_FIELD));
    expect(await screen.findByRole("option", { name: "Status" })).toBeTruthy();

    expect(
      screen.queryByRole("option", { name: "PR / review state" })
    ).toBeNull();

    expect(screen.queryByRole("option", { name: "Author" })).toBeNull();
    fireEvent.click(await screen.findByRole("option", OWNER_DIMENSION));

    await waitFor(() =>
      expect(screen.getByRole("button", ONE_GROUPING_LEVEL)).toBeTruthy()
    );

    for (const band of [ALEX, BLAKE]) {
      expect(
        screen.getByRole("button", { expanded: true, name: band })
      ).toBeTruthy();
    }

    expect(renderedRowCount()).toBe(ROWS.length);
  });

  it.each([
    ["a source without updatePriority", dataSource, false],
    [
      "a source with updatePriority",
      { ...dataSource, updatePriority: vi.fn() },
      true,
    ],
    [
      "the local source over a preload that carries the write",
      { ...dataSource, updatePriority: localSourceUpdatePriority(true) },
      true,
    ],
    [
      "the local source over an older preload without it",
      { ...dataSource, updatePriority: localSourceUpdatePriority(false) },
      false,
    ],
  ] as const)(
    "offers the Priority column only for %s",
    async (_label, source, offered) => {
      renderView(source, undefined, [BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY]);

      await waitFor(() => expect(renderedRowCount()).toBe(ROWS.length));
      expect(document.querySelector(PRIORITY_HEADER_SELECTOR) !== null).toBe(
        offered
      );

      const [optionsTrigger] = screen.getAllByRole("button", OPTIONS_TRIGGER);
      openMenu(optionsTrigger!);
      await screen.findByRole("menuitem", REPOSITORY_ENTRY);
      expect(
        screen.queryByRole("menuitem", { name: PRIORITY_LABEL }) !== null
      ).toBe(offered);
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });

      openFilterFields();
      await screen.findByRole("menuitem", { name: RE_REPOSITORY_FACET });
      expect(
        screen.queryByRole("menuitem", { name: RE_PRIORITY_FACET }) !== null
      ).toBe(offered);

      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });

      fireEvent.click(screen.getByRole("button", GROUP_TRIGGER));
      fireEvent.click(screen.getByRole("combobox", PRIMARY_GROUPING_FIELD));
      await screen.findByRole("option", REPOSITORY_ENTRY);
      expect(
        screen.queryByRole("option", { name: PRIORITY_LABEL }) !== null
      ).toBe(offered);
    }
  );

  it.each([
    ["a source without supportsTags", dataSource, false],
    ["a source with supportsTags", { ...dataSource, supportsTags: true }, true],
  ] as const)(
    "offers the Tags column only for %s",
    async (_label, source, offered) => {
      renderView(source, undefined, [BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY]);

      await waitFor(() => expect(renderedRowCount()).toBe(ROWS.length));
      expect(document.querySelector(TAGS_HEADER_SELECTOR) !== null).toBe(
        offered
      );

      const [optionsTrigger] = screen.getAllByRole("button", OPTIONS_TRIGGER);
      openMenu(optionsTrigger!);
      await screen.findByRole("menuitem", REPOSITORY_ENTRY);
      expect(
        screen.queryByRole("menuitem", { name: TAGS_LABEL }) !== null
      ).toBe(offered);
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });

      openFilterFields();
      await screen.findByRole("menuitem", { name: RE_REPOSITORY_FACET });
      expect(
        screen.queryByRole("menuitem", { name: RE_TAGS_FACET }) !== null
      ).toBe(offered);
    }
  );

  it.each([
    ["a source without supportsProject", dataSource, false],
    [
      "a source with supportsProject",
      { ...dataSource, supportsProject: true },
      true,
    ],
  ] as const)(
    "offers the Project column only for %s",
    async (_label, source, offered) => {
      renderView(source, undefined, [BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY]);

      await waitFor(() => expect(renderedRowCount()).toBe(ROWS.length));
      expect(document.querySelector(PROJECT_HEADER_SELECTOR) !== null).toBe(
        offered
      );

      const [optionsTrigger] = screen.getAllByRole("button", OPTIONS_TRIGGER);
      openMenu(optionsTrigger!);
      await screen.findByRole("menuitem", REPOSITORY_ENTRY);
      expect(
        screen.queryByRole("menuitem", { name: PROJECT_LABEL }) !== null
      ).toBe(offered);
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });
    }
  );

  it("never offers supportsTags or supportsProject from the local source", () => {
    const localSource = createLocalBranchesDataSource({
      branchesApi: {},
    } as Parameters<typeof createLocalBranchesDataSource>[0]);
    expect(localSource.supportsTags).toBeUndefined();
    expect(localSource.supportsProject).toBeUndefined();
  });

  it.each([
    ["a source without supportsTags", dataSource, false],
    ["a source with supportsTags", { ...dataSource, supportsTags: true }, true],
  ] as const)(
    "asks the producer to filter by tag only for %s",
    async (_label, source, applied) => {
      renderView(
        source,
        undefined,
        [BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY],
        `/branches?${BRANCH_FILTER_PARAMS.tags}=${LINKED_TAG_ID}`
      );

      await waitFor(() => expect(renderedRowCount()).toBe(ROWS.length));
      const requestedTags = listMock.mock.calls.flatMap(
        ([options]) => options.tags ?? []
      );

      expect(requestedTags.includes(LINKED_TAG_ID)).toBe(applied);
    }
  );

  it("keeps sorting but not grouping at the flag's closed default", async () => {
    renderView(dataSource);

    await waitFor(() => expect(renderedRowCount()).toBe(ROWS.length));

    expect(screen.queryByRole("button", GROUP_TRIGGER)).toBeNull();
    expect(screen.getByRole("button", { name: "Sort" })).toBeTruthy();
    expect(
      document.body.querySelector(
        '[role="columnheader"][data-column-id="repo"] button'
      )
    ).not.toBeNull();
  });

  it("ISS-13020 AC-1: the toolbar Sort reads 'Sort' with no active chip at the default ordering", async () => {
    renderView(dataSource);

    await waitFor(() => expect(renderedRowCount()).toBe(ROWS.length));

    expect(screen.getByRole("button", { name: "Sort" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear sort" })).toBeNull();
  });
});

function openMenu(trigger: HTMLElement): void {
  if (trigger.getAttribute("aria-haspopup") === "dialog") {
    fireEvent.click(trigger);
    return;
  }
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
}

function openFilterFields(): void {
  openMenu(screen.getByRole("button", FILTER_TRIGGER));
  openMenu(screen.getByRole("button", { name: "Add filter" }));
}

function renderedRowCount(): number {
  return [...document.querySelectorAll<HTMLElement>(GRID_ROW_SELECTOR)].filter(
    (row) => !isGridChromeRowId(row.dataset.gridRowId ?? "")
  ).length;
}

function makeServerListResult(items: WireBranchRow[]): BranchListResponse {
  const emptyFacet = {
    availability: BranchListFacetAvailability.Complete,
    options: [],
  };
  return {
    facets: {
      collaborators: emptyFacet,
      lastActiveRanges: emptyFacet,
      names: emptyFacet,
      owners: emptyFacet,
      pullRequests: emptyFacet,
      repositories: emptyFacet,
      statuses: emptyFacet,
      tags: emptyFacet,
    },
    items,
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
      limit: 25,
      now: "2026-08-18T18:00:00.000Z",
      offset: 0,
      requestedOffset: 0,
    },
    total: items.length,
    viewerScope: BranchViewerScope.Self,
  };
}

function localSourceUpdatePriority(preloadCarriesWrite: boolean) {
  return createLocalBranchesDataSource({
    branchesApi: {
      ...(preloadCarriesWrite ? { updatePriority: vi.fn() } : {}),
    },
  } as Parameters<typeof createLocalBranchesDataSource>[0]).updatePriority;
}
