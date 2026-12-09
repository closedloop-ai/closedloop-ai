import { DEFAULT_TABLE_PAGE_SIZE } from "@closedloop-ai/design-system/components/ui/table-page-size-select";
import {
  type BranchAnalytics,
  type BranchListResponse,
  BranchStatus,
  type BranchUsageSummary,
  BranchViewerScope,
  type BranchRow as WireBranchRow,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListCapability,
  BranchListFacetAvailability,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import { BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY } from "@repo/api/src/types/branches-cohort-transparency-flag";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import type {
  BranchesDataSource,
  BranchListOptions,
} from "@repo/app/branches/data-source/branches-data-source";
import { branchesKeys } from "@repo/app/branches/hooks/use-branches";
import {
  type BranchFilters,
  DEFAULT_BRANCH_FILTERS,
} from "@repo/app/branches/lib/branch-row";
import { MY_TASKS_RECENCY_SHOW_ALL_LABEL } from "@repo/app/my-tasks/lib/my-tasks-recency-window";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { DEFAULT_QUERY_STALE_TIME_MS } from "@repo/app/shared/query/query-client";
import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { desktopBranchDetailHref } from "../../../shared-branches/branch-hrefs";
import { renderView, wireRow } from "./test-helpers";

const {
  beginSignInMock,
  openGitHubConnectMock,
  useDesktopAuthMock,
  summaryCardsPropsMock,
  applyArrangementMock,
  setSharedDateRangeMock,
  savedViewsApplyMock,
  savedViewsSnapshotMock,
  savedViewsPropMock,
  useSharedDateRangeMock,
} = vi.hoisted(() => ({
  beginSignInMock: vi.fn(),
  openGitHubConnectMock: vi.fn(),
  useDesktopAuthMock: vi.fn(),
  summaryCardsPropsMock: vi.fn(),
  applyArrangementMock: vi.fn(),
  setSharedDateRangeMock: vi.fn(),
  savedViewsApplyMock: vi.fn(),
  savedViewsSnapshotMock: vi.fn(),
  savedViewsPropMock: vi.fn(),
  useSharedDateRangeMock: vi.fn(),
}));

vi.mock("@repo/app/branches/components/branches-summary-cards", () => ({
  BranchesSummaryCards: (props: { approved?: boolean }) => {
    summaryCardsPropsMock(props);
    return null;
  },
}));
vi.mock(
  "@repo/app/branches/components/branches-list-toolbar-v2",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/branches/components/branches-list-toolbar-v2")
    >()),
    BranchesListToolbarV2: (props: { savedViews?: unknown }) => {
      savedViewsPropMock(props.savedViews);
      return null;
    },
  })
);

vi.mock("@repo/app/branches/hooks/use-branch-saved-views", () => ({
  useBranchSavedViewsStore: () => ({ isArrangementSettled: true }),
  useBranchSavedViews: (
    _store: unknown,
    snapshot: unknown,
    apply: {
      applyArrangement: (a: {
        sortKey: string;
        sortDir: string;
        dateRange: string;
        hiddenColumns: string[];
        columnOrder: string[];
        columnWidths: Record<string, number>;
        pageSize?: number;
      }) => void;
      applyFilters: (f: unknown) => void;
    }
  ) => {
    savedViewsSnapshotMock(snapshot);
    savedViewsApplyMock(apply);
    return {
      views: [],
      activeViewId: null,
      modified: false,
      isArrangementSettled: true,
      onSelectView: vi.fn(),
      onCreateView: vi.fn(),
      onUpdateView: vi.fn(),
      onRenameView: vi.fn(),
      onDeleteView: vi.fn(),
    };
  },
}));
vi.mock("@repo/app/branches/data-source/branches-live-bridge", () => ({
  BranchesLiveBridge: () => null,
}));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));

vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: useSharedDateRangeMock,
}));

const { viewStateOverrides } = vi.hoisted(() => ({
  viewStateOverrides: {} as { columnOrder?: string[]; pageSize?: number },
}));

vi.mock(
  "@repo/app/branches/hooks/use-branch-view-state",
  async (importOriginal) => {
    const { useMemoryRememberedStore } = await import(
      "@repo/app/shared/remembered-view/remembered-view-stores"
    );
    return {
      ...(await importOriginal<
        typeof import("@repo/app/branches/hooks/use-branch-view-state")
      >()),
      useBranchViewState: (_persistKey: string, approved = false) => ({
        isViewReady: true,
        sortKey: "updated",
        sortDir: "desc",
        dateRange: "all",
        visibleColumns: new Set(
          approved
            ? [
                "owner",
                "collaborators",
                "sessions",
                "changes",
                "status",
                "pr",
                "lastActivity",
                "repo",
                "tags",
                "project",
              ]
            : [
                "repo",
                "owner",
                "status",
                "updated",
                "sessions",
                "changes",
                "behindAhead",
                "pr",
                "checks",
              ]
        ),
        columnOrder:
          viewStateOverrides.columnOrder ??
          (approved
            ? ["status", "owner", "sessions"]
            : [
                "repo",
                "owner",
                "status",
                "lastActivity",
                "sessions",
                "changes",
              ]),
        setColumnOrder: vi.fn(),
        columnWidths: { status: 220 },
        setColumnWidth: vi.fn(),
        pageSize: viewStateOverrides.pageSize ?? 100,
        setPageSize: vi.fn(),
        setSort: vi.fn(),
        toggleSortDir: vi.fn(),
        setDateRange: vi.fn(),
        toggleColumn: vi.fn(),
        resetColumns: vi.fn(),
        resetView: vi.fn(),
        remembered: {
          applyArrangement: applyArrangementMock,
          store: useMemoryRememberedStore(),
        },
      }),
    };
  }
);

const COHORT_CLAIM_PATTERN =
  /Updating Branches for|Couldn't update Branches for/i;
const RETRY_BUTTON_NAME_PATTERN = /retry/i;
const HIDDEN_REVEAL_TEXT_PATTERN = /hidden/;
const RETIRED_BRANCHES_HIDE_CRUFT_FLAG = "branches-hide-cruft";

let listItems: WireBranchRow[] = [wireRow];
const listMock = vi.fn();

const dataSource: BranchesDataSource = {
  scope: "local",
  list: listMock,
  detail: () => new Promise<never>(() => undefined),
  comments: () => new Promise<never>(() => undefined),
  trace: () => Promise.resolve(unavailableBranchTraceResult()),
  usage: () => new Promise<BranchUsageSummary>(() => undefined),
  analytics: () => Promise.resolve(makeBranchAnalytics()),
};

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

type BranchQueryFreshnessOptions = {
  refetchOnWindowFocus?: unknown;
  staleTime?: unknown;
};

let desktopApiDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(viewStateOverrides, {
    columnOrder: undefined,
    pageSize: undefined,
  });
  useSharedDateRangeMock.mockReturnValue({
    dateRange: "all",
    setDateRange: setSharedDateRangeMock,
  });
  listItems = [wireRow];
  listMock.mockImplementation(() =>
    Promise.resolve({
      items: listItems,
      total: listItems.length,
      viewerScope: BranchViewerScope.Self,
    })
  );
  beginSignInMock.mockResolvedValue({ ok: true });
  openGitHubConnectMock.mockResolvedValue({
    ok: true,
    url: "http://localhost:3000/api/integrations/github?returnTo=%2Fbranches",
  });
  useDesktopAuthMock.mockReturnValue({
    state: {
      status: "authenticated",
      userId: "user-1",
      organizationId: "org-1",
    },
    beginSignIn: beginSignInMock,
  });
  desktopApiDescriptor = Object.getOwnPropertyDescriptor(window, "desktopApi");
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { openGitHubConnect: openGitHubConnectMock },
  });
});

afterEach(() => {
  if (desktopApiDescriptor) {
    Object.defineProperty(window, "desktopApi", desktopApiDescriptor);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("BranchesView row → detail links", () => {
  it("does not announce a cohort notice during initial loading or failure", async () => {
    useSharedDateRangeMock.mockReturnValue({
      dateRange: "7d",
      setDateRange: setSharedDateRangeMock,
    });
    const pendingSource = {
      ...dataSource,
      list: () => new Promise<never>(() => undefined),
    };
    const pending = renderView(pendingSource, undefined, [
      BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY,
    ]);
    expect(screen.queryByText(COHORT_CLAIM_PATTERN)).toBeNull();
    pending.unmount();

    const failedSource = {
      ...dataSource,
      list: () => Promise.reject(new Error("list unavailable")),
    };
    renderView(failedSource, undefined, [
      BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY,
    ]);
    await screen.findByRole("button", { name: RETRY_BUTTON_NAME_PATTERN });
    expect(screen.queryByText(COHORT_CLAIM_PATTERN)).toBeNull();
  });

  it("reuses each fresh UTC-day query key across remounts and range returns", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-20T12:00:00.000Z"));
    useSharedDateRangeMock.mockReturnValue({
      dateRange: "30d",
      setDateRange: setSharedDateRangeMock,
    });
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: DEFAULT_QUERY_STALE_TIME_MS },
      },
    });

    try {
      const first = renderView(dataSource, queryClient);
      await waitFor(() => expect(listMock).toHaveBeenCalledTimes(1));
      first.unmount();
      vi.setSystemTime(new Date("2026-06-20T12:00:00.001Z"));

      const sameDay = renderView(dataSource, queryClient);
      await screen.findByText("feature/x");
      expect(listMock).toHaveBeenCalledTimes(1);
      sameDay.unmount();

      useSharedDateRangeMock.mockReturnValue({
        dateRange: "7d",
        setDateRange: setSharedDateRangeMock,
      });
      const otherRange = renderView(dataSource, queryClient);
      await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));
      otherRange.unmount();

      useSharedDateRangeMock.mockReturnValue({
        dateRange: "30d",
        setDateRange: setSharedDateRangeMock,
      });
      const cachedRange = renderView(dataSource, queryClient);
      await screen.findByText("feature/x");
      expect(listMock).toHaveBeenCalledTimes(2);
      cachedRange.unmount();
      vi.setSystemTime(new Date("2026-06-21T00:00:00.000Z"));

      renderView(dataSource, queryClient);
      await waitFor(() => expect(listMock).toHaveBeenCalledTimes(3));
    } finally {
      queryClient.clear();
      vi.useRealTimers();
    }
  });

  it("requests a server page over a window that includes the in-progress UTC day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-20T12:00:00.000Z"));
    useSharedDateRangeMock.mockReturnValue({
      dateRange: "30d",
      setDateRange: setSharedDateRangeMock,
    });

    try {
      renderView(dataSource);
      await waitFor(() => expect(listMock).toHaveBeenCalled());

      const filters = listMock.mock.lastCall?.[0];
      expect(filters?.endDate).toBe("2026-06-20T23:59:59.999Z");
      expect(filters?.startDate).toBe("2026-05-22T00:00:00.000Z");
      expect(filters).toMatchObject({
        pageMode: BranchListPageMode.Server,
        limit: DEFAULT_TABLE_PAGE_SIZE,
        offset: 0,
      });
      expect(Date.parse(filters?.endDate ?? "")).toBeGreaterThan(Date.now());
    } finally {
      vi.useRealTimers();
    }
  });

  it("requests one fixed producer page for split-capable cloud sources", async () => {
    const emptyFacet = {
      availability: BranchListFacetAvailability.Complete,
      options: [],
    };
    viewStateOverrides.pageSize = DEFAULT_TABLE_PAGE_SIZE;
    const splitDataSource = {
      ...dataSource,
      scope: "http",
    };
    listMock.mockResolvedValue({
      items: makeNumberedBranchRows(DEFAULT_TABLE_PAGE_SIZE),
      total: 47,
      viewerScope: BranchViewerScope.Self,
      pageInfo: {
        capability: BranchListCapability.ServerPaginationV1,
        limit: BRANCH_LIST_SERVER_PAGE_SIZE,
        offset: 0,
        requestedOffset: 0,
        now: "2026-08-18T18:00:00.000Z",
      },
      facets: {
        names: emptyFacet,
        owners: emptyFacet,
        collaborators: emptyFacet,
        statuses: emptyFacet,
        pullRequests: emptyFacet,
        lastActiveRanges: emptyFacet,
        repositories: emptyFacet,
        tags: emptyFacet,
      },
    });

    renderView(splitDataSource);

    await waitFor(() =>
      expect(listMock).toHaveBeenCalledWith(
        expect.objectContaining({
          pageMode: BranchListPageMode.Server,
          limit: DEFAULT_TABLE_PAGE_SIZE,
          offset: 0,
          sortKey: BranchListSortKey.LastActivity,
          sortDir: BranchListSortDirection.Desc,
        })
      )
    );
    expect(await screen.findByText("feature/sort-01")).toBeTruthy();
  });

  it("renders filter-empty copy when a server-side facet returns no rows", async () => {
    useSharedDateRangeMock.mockReturnValue({
      dateRange: "30d",
      setDateRange: setSharedDateRangeMock,
    });
    const splitDataSource = {
      ...dataSource,
      scope: "http",
    };
    listMock
      .mockResolvedValueOnce(makeServerListResult([wireRow]))
      .mockResolvedValueOnce(makeServerListResult([]));

    renderView(splitDataSource);
    expect(await screen.findByText("feature/x")).toBeDefined();

    const apply = savedViewsApplyMock.mock.calls.at(-1)?.[0] as
      | { applyFilters: (filters: BranchFilters) => void }
      | undefined;
    act(() => {
      apply?.applyFilters({
        ...DEFAULT_BRANCH_FILTERS,
        owners: ["missing-owner"],
      });
    });

    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));
    expect(listMock.mock.lastCall?.[0]).toMatchObject({
      owners: ["missing-owner"],
      pageMode: BranchListPageMode.Server,
    });
    expect(await screen.findByText("No matching branches")).toBeDefined();
    expect(
      screen.getByText(
        "No branches match the current filters. Try clearing a filter."
      )
    ).toBeDefined();
    expect(
      screen.queryByText("No branches were active in the selected date range.")
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: MY_TASKS_RECENCY_SHOW_ALL_LABEL })
    ).toBeNull();
    expect(screen.queryByText("No branches yet")).toBeNull();
  });

  it("returns to the first server page when the sort changes", async () => {
    viewStateOverrides.pageSize = DEFAULT_TABLE_PAGE_SIZE;
    const rows = makeNumberedBranchRows(60);
    listMock.mockImplementation((filters: BranchListOptions) => {
      const offset = filters.offset ?? 0;
      return Promise.resolve({
        ...makeServerListResult(
          rows.slice(offset, offset + DEFAULT_TABLE_PAGE_SIZE)
        ),
        total: rows.length,
        pageInfo: {
          capability: BranchListCapability.ServerPaginationV1,
          limit: DEFAULT_TABLE_PAGE_SIZE,
          offset,
          requestedOffset: offset,
          now: "2026-08-18T18:00:00.000Z",
        },
      });
    });
    renderView(dataSource);

    expect(await screen.findByText("1–25 of 60")).toBeDefined();
    fireEvent.click(screen.getByLabelText("Go to next page"));
    expect(await screen.findByText("26–50 of 60")).toBeDefined();
    expect(listMock.mock.lastCall?.[0]).toMatchObject({ offset: 25 });

    fireEvent.click(screen.getByRole("button", { name: "Name" }));
    expect(await screen.findByText("1–25 of 60")).toBeDefined();
  });

  it("renders the exact approved schema without a Desktop Labs flag", async () => {
    viewStateOverrides.columnOrder = [];
    renderView(
      dataSource,
      undefined,
      [],
      "/branches",
      true,
      createStaticFeatureFlagAdapter({ enabledFlags: [] })
    );

    const headings = await screen.findAllByRole("heading", {
      level: 1,
      name: "Branches",
    });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.classList.contains("sr-only")).toBe(true);
    const scrollRegion = screen.getByRole("region", { name: "Branches" });
    expect(scrollRegion.tagName).toBe("DIV");
    expect(scrollRegion.tabIndex).toBe(0);
    expect([...scrollRegion.classList]).toEqual(
      expect.arrayContaining(["min-h-0", "flex-1", "overflow-auto"])
    );
    await screen.findByText("feature/x");
    expect(
      screen
        .getAllByRole("columnheader")
        .map((header) => header.textContent?.trim())
    ).toEqual([
      "Name",
      "Owner",
      "Collaborators",
      "Linked sessions",
      "Changes",
      "Status",
      "Pull request",
      "Last active",
      "Repository",
    ]);
  });

  it("links rows into the detail route", async () => {
    const { container } = renderView(dataSource);

    expect(await screen.findByText("feature/x")).toBeDefined();
    await waitFor(() =>
      expect(
        container.querySelector(`a[href="${desktopBranchDetailHref(wireRow)}"]`)
      ).not.toBeNull()
    );
  });

  it("inherits the ambient query freshness, as Sessions does (ISS-10626)", async () => {
    const { queryClient } = renderView(dataSource);

    expect(await screen.findByText("feature/x")).toBeDefined();

    for (const root of [branchesKeys.lists(), branchesKeys.analyticsRoot()]) {
      const query = queryClient
        .getQueryCache()
        .findAll({ queryKey: root })
        .find((candidate) => candidate.queryKey.length > 2);
      const options = query?.options as BranchQueryFreshnessOptions | undefined;
      expect(options?.staleTime).toBe(Number.POSITIVE_INFINITY);
      expect(options?.refetchOnWindowFocus).toBeUndefined();
    }
  });
});

describe("BranchesView always shows merged + agent/bot branches (FEA-4004)", () => {
  const mergedWireRow: WireBranchRow = {
    ...wireRow,
    id: "owner%2Frepo::landed",
    branchName: "feature/landed",
    status: BranchStatus.Merged,
  };
  const agentWireRow: WireBranchRow = {
    ...wireRow,
    id: "owner%2Frepo::worktree-agent-x",
    branchName: "worktree-agent-deadbeef",
    sessionIds: [],
  };

  it("renders merged and session-less agent branches by default, with no hidden reveal", async () => {
    listItems = [wireRow, mergedWireRow, agentWireRow];
    renderView(dataSource, undefined, [RETIRED_BRANCHES_HIDE_CRUFT_FLAG]);

    expect(await screen.findByText("feature/x")).toBeDefined();
    expect(screen.getByText("feature/landed")).toBeDefined();
    expect(screen.getByText("worktree-agent-deadbeef")).toBeDefined();
    expect(screen.queryByText(HIDDEN_REVEAL_TEXT_PATTERN)).toBeNull();
  });
});

describe("BranchesView empty state (FEA-3988)", () => {
  it("renders the genuine 'No branches yet' onboarding state when no branches exist at all", async () => {
    listItems = [];
    const { container } = renderView(dataSource);

    expect(await screen.findByText("No branches yet")).toBeDefined();
    expect(
      screen.getByText(
        "Branches appear here once they're synced from your connected provider."
      )
    ).toBeDefined();
    expect(container.querySelector("svg")).not.toBeNull();
    expect(screen.queryByText("No matching branches")).toBeNull();
  });
});

describe("BranchesView saved-view apply wiring (FEA-4180, Electron surface)", () => {
  it("routes a switched view's arrangement through view-state AND its window through the shared date-range store together", async () => {
    renderView(dataSource);
    await screen.findByText("feature/x");

    const apply = savedViewsApplyMock.mock.calls.at(-1)?.[0] as
      | {
          applyArrangement: (a: {
            sortKey: string;
            sortDir: string;
            dateRange: string;
            hiddenColumns: string[];
            columnOrder: string[];
            columnWidths: Record<string, number>;
            pageSize?: number;
          }) => void;
        }
      | undefined;
    expect(apply?.applyArrangement).toBeTypeOf("function");

    apply?.applyArrangement({
      sortKey: "name",
      sortDir: "asc",
      dateRange: "30d",
      hiddenColumns: ["repo"],
      columnOrder: ["status", "owner"],
      columnWidths: { owner: 140 },
      pageSize: 500,
    });

    expect(applyArrangementMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sortKey: "name",
        sortDir: "asc",
        hiddenColumns: ["repo"],
        columnOrder: ["status", "owner"],
        columnWidths: { owner: 140 },
        pageSize: 500,
      })
    );
    expect(setSharedDateRangeMock).toHaveBeenCalledWith("30d");
  });

  it("captures the live widths and rows-per-page into the saved-view snapshot", async () => {
    renderView(dataSource);
    await screen.findByText("feature/x");

    const snapshot = savedViewsSnapshotMock.mock.calls.at(-1)?.[0] as
      | { columnWidths?: Record<string, number>; pageSize?: number }
      | undefined;
    expect(snapshot?.columnWidths).toEqual({ status: 220 });
    expect(snapshot?.pageSize).toBe(100);
  });

  it("hands the summary cards the page analytics read under the applied filter", async () => {
    const filteredAnalytics = makeBranchAnalytics();
    const unfilteredAnalytics = makeBranchAnalytics();
    const analytics = vi.fn<BranchesDataSource["analytics"]>((filters) =>
      Promise.resolve(
        filters.owners?.includes("alice")
          ? filteredAnalytics
          : unfilteredAnalytics
      )
    );
    listMock.mockResolvedValue(makeServerListResult([wireRow]));
    renderView({ ...dataSource, analytics });
    await screen.findByText("feature/x");

    const apply = savedViewsApplyMock.mock.calls.at(-1)?.[0] as
      | { applyFilters: (filters: BranchFilters) => void }
      | undefined;
    act(() => {
      apply?.applyFilters({
        ...DEFAULT_BRANCH_FILTERS,
        owners: ["alice"],
      });
    });

    await waitFor(() => {
      const props = summaryCardsPropsMock.mock.calls.at(-1)?.[0] as
        | { analytics?: BranchAnalytics }
        | undefined;
      expect(props?.analytics).toBe(filteredAnalytics);
    });
    expect(analytics.mock.lastCall?.[0]).toMatchObject({
      owners: ["alice"],
      pageMode: BranchListPageMode.Server,
    });
  });
});

function makeNumberedBranchRows(count: number): WireBranchRow[] {
  return Array.from({ length: count }, (_, index) => ({
    ...wireRow,
    id: `owner%2Frepo::sort-${index + 1}`,
    branchName: `feature/sort-${String(index + 1).padStart(2, "0")}`,
    lastActivityAt: `2026-06-17T12:${String(index % 60).padStart(
      2,
      "0"
    )}:00.000Z`,
  }));
}

function makeServerListResult(items: WireBranchRow[]): BranchListResponse {
  const emptyFacet = {
    availability: BranchListFacetAvailability.Complete,
    options: [],
  };
  return {
    items,
    total: items.length,
    viewerScope: BranchViewerScope.Self,
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      requestedOffset: 0,
      now: "2026-08-18T18:00:00.000Z",
    },
    facets: {
      names: {
        availability: BranchListFacetAvailability.Complete,
        options: items.map((item) => ({
          id: item.branchName,
          label: item.branchName,
          count: 1,
        })),
      },
      owners: emptyFacet,
      collaborators: emptyFacet,
      statuses: emptyFacet,
      pullRequests: emptyFacet,
      lastActiveRanges: emptyFacet,
      repositories: emptyFacet,
      tags: emptyFacet,
    },
  };
}
