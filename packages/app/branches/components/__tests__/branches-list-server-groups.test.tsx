import type {
  BranchListResponse,
  BranchQueryFilters,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListCapability,
  type BranchListGrouping,
  type BranchListGroupsResponse,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import { BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY } from "@repo/api/src/types/branches-list-column-controls-flag";
import { pagedListUiCellIdFromKeys } from "@repo/app/shared/hooks/use-paged-list-cells";
import { createDeferred } from "@repo/app/shared/test-fixtures/deferred";
import { QueryClient } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { makeBranchRow } from "../../data-source/__tests__/branch-row-test-fixture";
import type { BranchesDataSource } from "../../data-source/branches-data-source";
import {
  BranchesDataSourceProvider,
  type BranchesQueryPolicy,
} from "../../data-source/provider";
import { spyingSource } from "../../hooks/__tests__/server-page-test-utils";
import { BRANCHES_LIST_REFETCH_INTERVAL_MS } from "../../hooks/use-branches";
import { useBranchesServerGroups } from "../../hooks/use-branches-server-groups";
import { GROUPED_BY_REPO } from "../../lib/__tests__/support/branch-grouping-fixtures";
import { BRANCHES_LIST_LOADING_LABEL } from "../../lib/branches-list-loading-labels";
import { BRANCHES_RETRY_LABEL } from "../branches-empty-state";
import { BranchesListSurfaceV2 } from "../branches-list-surface-v2";
import { branchesListSurfaceV2SummaryPropsFixture } from "./branches-list-surface-v2-props.fixtures";
import { branchesToolbarPropsFixture } from "./branches-toolbar-props.fixtures";

const WEB = "acme/web";
const API = "acme/api";
const WEB_POPULATION = BRANCH_LIST_SERVER_PAGE_SIZE + 7;
const API_POPULATION = 2;
const POPULATION: BranchQueryFilters = {
  pageMode: BranchListPageMode.Server,
  limit: BRANCH_LIST_SERVER_PAGE_SIZE,
  offset: 0,
};
const VISIBLE_COLUMNS = new Set(["owner", "status", "repo"]);

describe("BranchesListSurfaceV2 grouped through GET /branches/groups", () => {
  it("counts each header over its population and reads each group's own rows", async () => {
    const source = groupedSource();
    renderGroupedList(source);

    const webHeader = await screen.findByRole("button", {
      name: new RegExp(`web\\s*${WEB_POPULATION}`),
    });
    const apiHeader = screen.getByRole("button", {
      name: new RegExp(`api\\s*${API_POPULATION}`),
    });
    await waitFor(() =>
      expect(renderedRowIds()).toHaveLength(
        BRANCH_LIST_SERVER_PAGE_SIZE + API_POPULATION
      )
    );

    expect(renderedRowIds().filter((id) => id.startsWith("web")).length).toBe(
      BRANCH_LIST_SERVER_PAGE_SIZE
    );
    expect(WEB_POPULATION).toBeGreaterThan(BRANCH_LIST_SERVER_PAGE_SIZE);
    expect(rowIdsUnder(webHeader).every((id) => id.startsWith("web"))).toBe(
      true
    );
    expect(rowIdsUnder(apiHeader)).toEqual(["api-0", "api-1"]);
    expect(new Set(renderedRowIds()).size).toBe(renderedRowIds().length);
    expect(source.listGroups).toHaveBeenCalledWith(
      expect.not.objectContaining({ offset: expect.anything() }),
      { groupBy: "repository" }
    );
    const repositoriesRead = source.list.mock.calls.map(
      ([filters]) => filters.repositories
    );
    expect(repositoriesRead).toEqual(expect.arrayContaining([[WEB], [API]]));
  });

  it("announces a pending appended page inside only its own group", async () => {
    const source = groupedSource();
    renderGroupedList(source, { continuous: true });

    const webHeader = await screen.findByRole("button", {
      name: new RegExp(String.raw`web\s*${WEB_POPULATION}`),
    });
    const apiHeader = screen.getByRole("button", {
      name: new RegExp(String.raw`api\s*${API_POPULATION}`),
    });
    await waitFor(() =>
      expect(rowIdsUnder(webHeader)).toHaveLength(BRANCH_LIST_SERVER_PAGE_SIZE)
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Load next web group page" })
    );

    await waitFor(() =>
      expect(source.list).toHaveBeenCalledWith(
        expect.objectContaining({
          repositories: [WEB],
          offset: BRANCH_LIST_SERVER_PAGE_SIZE,
        })
      )
    );
    const webGroup = webHeader.closest("[data-grid-cell-id]");
    const apiGroup = apiHeader.closest("[data-grid-cell-id]");
    if (!(webGroup instanceof HTMLElement && apiGroup instanceof HTMLElement)) {
      throw new Error("Expected two mounted Branches group containers");
    }
    expect(
      await within(webGroup).findByText(BRANCHES_LIST_LOADING_LABEL)
    ).toBeInTheDocument();
    expect(
      within(apiGroup).queryByText(BRANCHES_LIST_LOADING_LABEL)
    ).toBeNull();
    expect(rowIdsUnder(webHeader)).toHaveLength(BRANCH_LIST_SERVER_PAGE_SIZE);
  });

  it("puts the grouped list in its read-error state when a group's rows fail, and Retry re-reads them", async () => {
    const source = groupedSource();
    source.list.mockImplementation(() =>
      Promise.reject(new Error("cell read"))
    );
    renderGroupedList(source);

    const retry = await screen.findByRole("button", {
      name: BRANCHES_RETRY_LABEL,
    });
    const readsBeforeRetry = source.list.mock.calls.length;
    fireEvent.click(retry);

    await waitFor(() =>
      expect(source.list.mock.calls.length).toBeGreaterThan(readsBeforeRetry)
    );
  });

  it("retries a group append without replacing the rows that are already visible", async () => {
    const source = groupedSource();
    const nextCursor = `v1:${"a".repeat(64)}:${BRANCH_LIST_SERVER_PAGE_SIZE}:1795456800000`;
    const apiCursor = `v1:${"b".repeat(64)}:${BRANCH_LIST_SERVER_PAGE_SIZE}:1795456800000`;
    const apiAppend = createDeferred<BranchListResponse>();
    let failAppend = true;
    source.listGroups?.mockResolvedValue({
      groups: [
        { key: API, count: WEB_POPULATION },
        { key: WEB, count: WEB_POPULATION },
      ],
      total: 2 * WEB_POPULATION,
      pageInfo: { now: "2026-11-18T12:00:00.000Z" },
    });
    source.list.mockImplementation((filters) => {
      const isApiGroup = filters.repositories?.[0] === API;
      const cursor = isApiGroup ? apiCursor : nextCursor;
      const offset =
        filters.offsetCursor === cursor ? BRANCH_LIST_SERVER_PAGE_SIZE : 0;
      const page = cellPage({ ...filters, offset }, WEB_POPULATION);
      if (!page.pageInfo) {
        throw new Error("Expected a bounded fixture page");
      }
      if (isApiGroup && offset > 0) {
        return apiAppend.promise;
      }
      if (offset > 0 && failAppend) {
        return Promise.reject(new Error("append failed"));
      }
      return Promise.resolve({
        ...page,
        pageInfo: {
          ...page.pageInfo,
          continuation: offset === 0 ? { nextCursor: cursor } : {},
        },
      });
    });
    renderGroupedList(source, { continuous: true });
    const webHeader = await screen.findByRole("button", {
      name: new RegExp(String.raw`web\s*${WEB_POPULATION}`),
    });
    const apiHeader = screen.getByRole("button", {
      name: new RegExp(String.raw`api\s*${WEB_POPULATION}`),
    });
    await waitFor(() =>
      expect(rowIdsUnder(webHeader)).toHaveLength(BRANCH_LIST_SERVER_PAGE_SIZE)
    );
    await waitFor(() =>
      expect(rowIdsUnder(apiHeader)).toHaveLength(BRANCH_LIST_SERVER_PAGE_SIZE)
    );
    const original = rowIdsUnder(webHeader);
    fireEvent.click(
      screen.getByRole("button", { name: "Load next api group page" })
    );
    await waitFor(() =>
      expect(source.list).toHaveBeenCalledWith(
        expect.objectContaining({ offsetCursor: apiCursor })
      )
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Load next web group page" })
    );
    const retry = await screen.findByRole("button", {
      name: BRANCHES_RETRY_LABEL,
    });
    expect(rowIdsUnder(webHeader)).toEqual(original);

    failAppend = false;
    fireEvent.click(retry);
    await waitFor(() =>
      expect(rowIdsUnder(webHeader)).toHaveLength(WEB_POPULATION)
    );
    const apiReads = source.list.mock.calls.filter(
      ([filters]) => filters.repositories?.[0] === API
    );
    expect(apiReads).toHaveLength(2);
    const pendingApiPage = cellPage(
      {
        repositories: [API],
        offset: BRANCH_LIST_SERVER_PAGE_SIZE,
      },
      WEB_POPULATION
    );
    const apiPageInfo = pendingApiPage.pageInfo;
    if (!apiPageInfo) {
      throw new Error("Expected a bounded fixture page");
    }
    await act(async () =>
      apiAppend.resolve({
        ...pendingApiPage,
        pageInfo: { ...apiPageInfo, continuation: {} },
      })
    );
    await waitFor(() =>
      expect(rowIdsUnder(apiHeader)).toHaveLength(WEB_POPULATION)
    );
    expect(rowIdsUnder(webHeader).slice(0, original.length)).toEqual(original);
    const appendReads = source.list.mock.calls.filter(
      ([filters]) => filters.offsetCursor === nextCursor
    );
    expect(appendReads).toHaveLength(2);
  });

  it("restarts a group from its first page when Retry follows a 400 continuation failure (ISS-13709)", async () => {
    const source = groupedSource();
    const rejectedCursor = `v1:${"c".repeat(64)}:${BRANCH_LIST_SERVER_PAGE_SIZE}:1795456800000`;
    source.list.mockImplementation((filters) => {
      if (filters.offsetCursor === rejectedCursor) {
        return Promise.reject(new ApiError("Fixture refusal", 400));
      }
      const page = cellPage(filters);
      if (!page.pageInfo) {
        throw new Error("Expected a bounded fixture page");
      }
      return Promise.resolve({
        ...page,
        pageInfo: {
          ...page.pageInfo,
          continuation:
            filters.repositories?.[0] === WEB
              ? { nextCursor: rejectedCursor }
              : {},
        },
      });
    });
    renderGroupedList(source, { continuous: true });
    const webHeader = await screen.findByRole("button", {
      name: new RegExp(String.raw`web\s*${WEB_POPULATION}`),
    });
    await waitFor(() =>
      expect(rowIdsUnder(webHeader)).toHaveLength(BRANCH_LIST_SERVER_PAGE_SIZE)
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Load next web group page" })
    );
    const retry = await screen.findByRole("button", {
      name: BRANCHES_RETRY_LABEL,
    });
    const webFirstPageReads = () =>
      source.list.mock.calls.filter(
        ([filters]) =>
          filters.repositories?.[0] === WEB &&
          filters.offsetCursor === undefined
      ).length;
    const firstPageReadsBeforeRetry = webFirstPageReads();

    fireEvent.click(retry);

    await waitFor(() =>
      expect(webFirstPageReads()).toBeGreaterThan(firstPageReadsBeforeRetry)
    );
    const rejectedCursorReads = source.list.mock.calls.filter(
      ([filters]) => filters.offsetCursor === rejectedCursor
    );
    expect(rejectedCursorReads).toHaveLength(1);
  });

  it("keeps the page bands, uncounted, when the source counts no groups", async () => {
    const source = groupedSource();
    source.listGroups = undefined;
    renderGroupedList(source);

    await waitFor(() =>
      expect(screen.getByTestId("server-groups-state").textContent).toBe(
        "page-bands"
      )
    );
    expect(source.list).not.toHaveBeenCalled();
  });

  it("keeps the page bands and reads no headers while the column-controls flag is off", async () => {
    const source = groupedSource();
    renderGroupedList(source, { enabledFlags: [] });

    await waitFor(() =>
      expect(screen.getByTestId("server-groups-state").textContent).toBe(
        "page-bands"
      )
    );
    expect(source.listGroups).not.toHaveBeenCalled();
    expect(source.list).not.toHaveBeenCalled();
  });

  it("is pending, not page-banded, while a countable grouping's headers are on their way", async () => {
    const source = groupedSource();
    source.listGroups?.mockImplementation(
      () => new Promise<BranchListGroupsResponse>(() => undefined)
    );
    renderGroupedList(source);

    await waitFor(() => expect(source.listGroups).toHaveBeenCalled());
    expect(screen.getByTestId("server-groups-state").textContent).toBe(
      "pending"
    );
  });

  it("polls the headers and cells on the list cadence under the Branches query policy", async () => {
    const source = groupedSource();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const queryPolicy: BranchesQueryPolicy = { networkMode: "always" };
    renderGroupedList(source, { queryClient, queryPolicy });

    await waitFor(() =>
      expect(renderedRowIds()).toHaveLength(
        BRANCH_LIST_SERVER_PAGE_SIZE + API_POPULATION
      )
    );
    const groupedQueries = queryClient
      .getQueryCache()
      .getAll()
      .filter(
        (query) =>
          query.queryKey.includes("groups") ||
          query.queryKey.includes("group-cell")
      );
    expect(groupedQueries).toHaveLength(3);
    for (const query of groupedQueries) {
      expect(query.options).toMatchObject({
        networkMode: "always",
        refetchInterval: BRANCHES_LIST_REFETCH_INTERVAL_MS,
      });
    }
  });
});

type GroupedSource = BranchesDataSource & {
  list: ReturnType<
    typeof vi.fn<(filters: BranchQueryFilters) => Promise<BranchListResponse>>
  >;
  listGroups:
    | ReturnType<
        typeof vi.fn<
          (
            filters: BranchQueryFilters,
            grouping: BranchListGrouping
          ) => Promise<BranchListGroupsResponse>
        >
      >
    | undefined;
};

function groupedSource(): GroupedSource {
  const base = spyingSource("cloud");
  const list = vi.fn((filters: BranchQueryFilters) =>
    (filters.offset ?? 0) > 0
      ? new Promise<BranchListResponse>(() => undefined)
      : Promise.resolve(cellPage(filters))
  );
  const listGroups = vi.fn(
    (_filters: BranchQueryFilters, _grouping: BranchListGrouping) =>
      Promise.resolve({
        groups: [
          { key: API, count: API_POPULATION },
          { key: WEB, count: WEB_POPULATION },
        ],
        total: API_POPULATION + WEB_POPULATION,
        pageInfo: { now: "2026-11-18T12:00:00.000Z" },
      })
  );
  return { ...base, list, listGroups };
}

function cellPage(
  filters: BranchQueryFilters,
  populationOverride?: number
): BranchListResponse {
  const repository = filters.repositories?.[0];
  const population =
    populationOverride ??
    (repository === WEB ? WEB_POPULATION : API_POPULATION);
  const prefix = repository === WEB ? "web" : "api";
  const offset = filters.offset ?? 0;
  const limit = filters.limit ?? BRANCH_LIST_SERVER_PAGE_SIZE;
  const ids = Array.from(
    { length: Math.max(0, Math.min(limit, population - offset)) },
    (_, index) => `${prefix}-${offset + index}`
  );
  return {
    items: ids.map((id) => ({
      ...makeBranchRow(id),
      repoFullName: repository ?? null,
    })),
    total: population,
    hasMore: offset + ids.length < population,
    viewerScope: "self",
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset,
      requestedOffset: offset,
      now: "2026-11-18T12:00:00.000Z",
    },
  };
}

function GroupedList({ continuous }: { continuous: boolean }) {
  const { serverGroups, isPending } = useBranchesServerGroups({
    collapsedGroups: undefined,
    enabled: true,
    filters: POPULATION,
    grouping: GROUPED_BY_REPO,
    useOffsetContinuation: continuous,
  });
  const items = serverGroups?.rows ?? [];
  return (
    <>
      <span data-testid="server-groups-state">
        {groupedState(serverGroups !== undefined, isPending)}
      </span>
      {continuous ? (
        <>
          <button
            onClick={() =>
              serverGroups?.continuation?.onCellNearEnd(
                pagedListUiCellIdFromKeys(WEB)
              )
            }
            type="button"
          >
            Load next web group page
          </button>
          <button
            onClick={() =>
              serverGroups?.continuation?.onCellNearEnd(
                pagedListUiCellIdFromKeys(API)
              )
            }
            type="button"
          >
            Load next api group page
          </button>
        </>
      ) : null}
      <BranchesListSurfaceV2
        allRows={items}
        {...branchesListSurfaceV2SummaryPropsFixture()}
        grouping={GROUPED_BY_REPO}
        hasActiveFilters={false}
        hasWindow={false}
        isError={false}
        isPending={isPending}
        isPlaceholderData={false}
        items={items}
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        onRetry={() => undefined}
        onShowAllTime={() => undefined}
        onSort={() => undefined}
        page={0}
        pageSize={BRANCH_LIST_SERVER_PAGE_SIZE}
        serverGroups={serverGroups}
        sortBy="lastActivity"
        sortDir="desc"
        toolbar={branchesToolbarPropsFixture({
          rows: items,
          visibleColumns: VISIBLE_COLUMNS,
        })}
        total={API_POPULATION + WEB_POPULATION}
        totalPages={2}
        visibleColumns={VISIBLE_COLUMNS}
      />
    </>
  );
}

function renderGroupedList(
  source: BranchesDataSource,
  {
    continuous = false,
    enabledFlags = [BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY],
    queryClient,
    queryPolicy,
  }: {
    continuous?: boolean;
    enabledFlags?: string[];
    queryClient?: QueryClient;
    queryPolicy?: BranchesQueryPolicy;
  } = {}
) {
  return render(
    <AppCoreStoryProviders enabledFlags={enabledFlags}>
      <BranchesDataSourceProvider
        dataSource={source}
        queryClient={queryClient}
        queryPolicy={queryPolicy}
      >
        <GroupedList continuous={continuous} />
      </BranchesDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

function renderedRowIds(): string[] {
  return branchRowIds([...document.querySelectorAll("[data-grid-row-id]")]);
}

function rowIdsUnder(header: HTMLElement): string[] {
  const group = header.closest("[data-grid-cell-id]");
  if (!(group instanceof HTMLElement)) {
    return [];
  }
  return branchRowIds([...group.querySelectorAll("[data-grid-row-id]")]);
}

function branchRowIds(rows: readonly Element[]): string[] {
  return rows.flatMap((row) => {
    const id = row.getAttribute("data-grid-row-id");
    return id !== null && BRANCH_ROW_ID.test(id) ? [id] : [];
  });
}

const BRANCH_ROW_ID = /^(web|api)-\d+$/;

function groupedState(hasServerGroups: boolean, isPending: boolean): string {
  if (hasServerGroups) {
    return "server";
  }
  return isPending ? "pending" : "page-bands";
}
