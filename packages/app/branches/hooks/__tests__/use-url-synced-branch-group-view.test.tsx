import {
  EMPTY_TABLE_COLLAPSED_GROUPS,
  TABLE_COLLAPSED_GROUP_PARAM,
  type TableCollapsedGroups,
} from "@repo/app/shared/lib/table-collapsed-groups";
import { TABLE_GROUP_PARAM } from "@repo/app/shared/lib/table-group-view-params";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";
import type { FeatureFlagAdapter } from "../../../shared/feature-flags/feature-flag-adapter";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import {
  branchGrouping,
  GROUPED_BY_OWNER,
  GROUPED_BY_REPO,
  requiredAxisKey,
} from "../../lib/__tests__/support/branch-grouping-fixtures";
import {
  BRANCH_FILTER_PARAMS,
  BRANCH_PAGE_PARAM,
  BRANCH_PAGE_SIZE_PARAM,
} from "../../lib/branch-filter-params";
import {
  type BranchFilters,
  BranchRowStatus,
  DEFAULT_BRANCH_FILTERS,
} from "../../lib/branch-row";
import {
  type BranchAppliedArrangement,
  DEFAULT_BRANCH_ARRANGEMENT,
} from "../../lib/branch-saved-views";
import { BranchSortDir, BranchSortKey } from "../../lib/branch-sort-group";
import { BRANCHES_REMEMBERED_VIEW } from "../../lib/branches-remembered-view";
import { useUrlSyncedBranchServerState } from "../use-branch-filter-state";
import { useBranchViewState } from "../use-branch-view-state";

const PERSIST_KEY = "group-view-url";
const TEST_USER_ID = "user_test";
const LIVE_VIEW_STORAGE_KEY = `branches:saved-view:${PERSIST_KEY}:approved:u:${TEST_USER_ID}`;
const BRANCHES_PATH = "/acme/branches";

const GROUPED_BY_STATUS = branchGrouping("status", TableGroupOrder.Descending);
const OWNER_AXIS = requiredAxisKey(GROUPED_BY_OWNER);
const REPO_AXIS = requiredAxisKey(GROUPED_BY_REPO);
const STATUS_AXIS = requiredAxisKey(GROUPED_BY_STATUS);

afterEach(() => {
  globalThis.history.replaceState(null, "", "/");
  localStorage.clear();
});

describe("useUrlSyncedBranchServerState grouping precedence", () => {
  it("lets a linked grouping and collapse win over the stored view", async () => {
    seedStoredView(GROUPED_BY_OWNER, {
      [OWNER_AXIS]: ["Alex"],
      [REPO_AXIS]: ["acme/api"],
    });
    const { result } = renderComposedAt(
      linkedPath([
        [TABLE_GROUP_PARAM, `repo:${TableGroupOrder.Ascending}`],
        [TABLE_COLLAPSED_GROUP_PARAM, "acme/web"],
      ])
    );

    await waitFor(() =>
      expect(storedOf(result.current.view).grouping).toEqual(GROUPED_BY_OWNER)
    );
    expect(result.current.server.grouping).toEqual(GROUPED_BY_REPO);
    expect(result.current.server.collapsedGroups).toEqual({
      [OWNER_AXIS]: ["Alex"],
      [REPO_AXIS]: ["acme/web"],
    });
  });

  it.each([
    ["an unknown field", "nope"],
    ["an inherited object key", "constructor"],
  ])(
    "falls back to the stored view for %s in the link",
    async (_case, field) => {
      const stored = { [OWNER_AXIS]: ["Alex"] };
      seedStoredView(GROUPED_BY_OWNER, stored);
      const { result } = renderComposedAt(
        linkedPath([
          [TABLE_GROUP_PARAM, field],
          [TABLE_COLLAPSED_GROUP_PARAM, "acme/web"],
        ])
      );

      await waitFor(() =>
        expect(result.current.server.grouping).toEqual(GROUPED_BY_OWNER)
      );
      expect(result.current.server.collapsedGroups).toEqual(stored);
    }
  );

  it("opens every band on the linked axis when the link names no collapsed band", async () => {
    seedStoredView(GROUPED_BY_OWNER, {
      [OWNER_AXIS]: ["Alex"],
      [REPO_AXIS]: ["a/b"],
    });
    const { result } = renderComposedAt(
      linkedPath([[TABLE_GROUP_PARAM, "repo"]])
    );

    await waitFor(() =>
      expect(
        storedOf(result.current.view).collapsedGroups?.[REPO_AXIS]
      ).toEqual(["a/b"])
    );
    expect(result.current.server.grouping).toEqual(
      branchGrouping("repo", TableGroupOrder.Custom)
    );
    expect(result.current.server.collapsedGroups).toEqual({
      [OWNER_AXIS]: ["Alex"],
    });
  });
});

describe("useUrlSyncedBranchServerState grouping URL writes", () => {
  it("writes a grouping restored after mount into the next page write", async () => {
    seedStoredView(GROUPED_BY_OWNER, { [OWNER_AXIS]: ["Alex", "Sam"] });
    const navigation = createMemoryNavigation({ initialPath: BRANCHES_PATH });
    const seenGroupings: TableGroupingState[] = [];
    const { result } = renderHook(
      () => {
        const composed = useComposedGroupView();
        seenGroupings.push(composed.server.grouping);
        return composed;
      },
      { wrapper: providers(navigation.adapter) }
    );

    await waitFor(() =>
      expect(result.current.server.grouping).toEqual(GROUPED_BY_OWNER)
    );
    expect(seenGroupings[0]).toEqual(EMPTY_TABLE_GROUPING);

    act(() => result.current.server.setPage(1));

    const params = currentParams(navigation.getCurrentHref());
    expect(params.get(BRANCH_PAGE_PARAM)).toBe("2");
    expect(params.getAll(TABLE_GROUP_PARAM)).toEqual(["owner:asc"]);
    expect(params.getAll(TABLE_COLLAPSED_GROUP_PARAM)).toEqual(["Alex", "Sam"]);
  });

  it("persists a band change to the saved view and the URL, and drops the link's statement", async () => {
    seedStoredView(GROUPED_BY_OWNER, { [OWNER_AXIS]: ["Alex"] });
    const path = linkedPath([
      [TABLE_GROUP_PARAM, `repo:${TableGroupOrder.Ascending}`],
      [TABLE_COLLAPSED_GROUP_PARAM, "acme/web"],
    ]);
    const navigation = createMemoryNavigation({ initialPath: path });
    globalThis.history.replaceState(null, "", path);
    const { result } = renderHook(() => useComposedGroupView(), {
      wrapper: providers(navigation.adapter),
    });
    await waitFor(() =>
      expect(storedOf(result.current.view).grouping).toEqual(GROUPED_BY_OWNER)
    );
    const next: TableCollapsedGroups = {
      [OWNER_AXIS]: ["Alex"],
      [REPO_AXIS]: ["acme/web", "acme/api"],
    };

    act(() => {
      result.current.server.commitCollapsedGroups(next);
      result.current.server.replaceViewParams();
    });

    const params = currentParams(navigation.getCurrentHref());
    expect(params.getAll(TABLE_GROUP_PARAM)).toEqual(["repo:asc"]);
    expect(params.getAll(TABLE_COLLAPSED_GROUP_PARAM)).toEqual([
      "acme/web",
      "acme/api",
    ]);
    await waitFor(() => {
      const persisted = JSON.parse(
        localStorage.getItem(LIVE_VIEW_STORAGE_KEY) ?? "{}"
      );
      expect(persisted.collapsedGroups).toEqual(next);
      expect(persisted.grouping).toEqual(GROUPED_BY_REPO);
    });

    act(() =>
      result.current.view.remembered.store.write({
        grouping: GROUPED_BY_STATUS,
      })
    );
    expect(result.current.server.grouping).toEqual(GROUPED_BY_STATUS);
  });

  it("keeps a just-applied owner facet when a band changes on a stale search snapshot", async () => {
    seedStoredView(GROUPED_BY_OWNER, EMPTY_TABLE_COLLAPSED_GROUPS);
    const navigation = createStaleSearchSnapshotNavigation(BRANCHES_PATH);
    const { result } = renderHook(() => useComposedGroupView(), {
      wrapper: providers(navigation.adapter),
    });
    await waitFor(() =>
      expect(result.current.server.grouping).toEqual(GROUPED_BY_OWNER)
    );

    act(() => result.current.server.handleFiltersChange(ownerFilter("Alex")));
    act(() => {
      result.current.server.commitCollapsedGroups({ [OWNER_AXIS]: ["Sam"] });
      result.current.server.replaceViewParams();
    });

    const params = currentParams(navigation.getCurrentHref());
    expect(params.getAll(BRANCH_FILTER_PARAMS.owners)).toEqual(["Alex"]);
    expect(params.getAll(TABLE_COLLAPSED_GROUP_PARAM)).toEqual(["Sam"]);
  });

  it("carries an applied arrangement's grouping into the filter apply that follows it", async () => {
    seedStoredView(GROUPED_BY_OWNER, { [OWNER_AXIS]: ["Alex"] });
    const path = linkedPath([
      [TABLE_GROUP_PARAM, `repo:${TableGroupOrder.Ascending}`],
      [TABLE_COLLAPSED_GROUP_PARAM, "acme/web"],
    ]);
    const navigation = createMemoryNavigation({ initialPath: path });
    globalThis.history.replaceState(null, "", path);
    const { result } = renderHook(() => useComposedGroupView(), {
      wrapper: providers(navigation.adapter),
    });
    await waitFor(() =>
      expect(storedOf(result.current.view).grouping).toEqual(GROUPED_BY_OWNER)
    );
    const arrangement: BranchAppliedArrangement = {
      ...DEFAULT_BRANCH_ARRANGEMENT,
      collapsedGroups: { [STATUS_AXIS]: [BranchRowStatus.Merged] },
      grouping: GROUPED_BY_STATUS,
      sortDir: BranchSortDir.Asc,
      sortKey: BranchSortKey.Name,
    };

    act(() => {
      result.current.server.applyArrangement(arrangement);
      result.current.server.handleFiltersChange(
        DEFAULT_BRANCH_FILTERS,
        arrangement.pageSize
      );
    });

    const applied = currentParams(navigation.getCurrentHref());
    expect(applied.getAll(TABLE_GROUP_PARAM)).toEqual(["status:desc"]);
    expect(applied.getAll(TABLE_COLLAPSED_GROUP_PARAM)).toEqual([
      BranchRowStatus.Merged,
    ]);
    expect(result.current.server.grouping).toEqual(GROUPED_BY_STATUS);
    act(() =>
      result.current.view.remembered.store.write({ grouping: GROUPED_BY_OWNER })
    );
    expect(result.current.server.grouping).toEqual(GROUPED_BY_OWNER);

    act(() => {
      result.current.server.applyArrangement(DEFAULT_BRANCH_ARRANGEMENT);
      result.current.server.handleFiltersChange(
        DEFAULT_BRANCH_FILTERS,
        DEFAULT_TABLE_PAGE_SIZE
      );
    });

    const ungrouped = currentParams(navigation.getCurrentHref());
    expect(ungrouped.has(TABLE_GROUP_PARAM)).toBe(false);
    expect(ungrouped.has(TABLE_COLLAPSED_GROUP_PARAM)).toBe(false);
  });

  it("keeps the rows-per-page when a band change is written", async () => {
    seedStoredView(GROUPED_BY_OWNER, EMPTY_TABLE_COLLAPSED_GROUPS);
    const navigation = createStaleSearchSnapshotNavigation(BRANCHES_PATH);
    const { result } = renderHook(() => useComposedGroupView(), {
      wrapper: providers(navigation.adapter),
    });
    await waitFor(() =>
      expect(result.current.server.grouping).toEqual(GROUPED_BY_OWNER)
    );

    act(() => result.current.server.setPageSize(50));
    act(() => {
      result.current.server.commitCollapsedGroups({ [OWNER_AXIS]: ["Sam"] });
      result.current.server.replaceViewParams();
    });

    const params = currentParams(navigation.getCurrentHref());
    expect(params.getAll(BRANCH_PAGE_SIZE_PARAM)).toEqual(["50"]);
    expect(params.getAll(TABLE_COLLAPSED_GROUP_PARAM)).toEqual(["Sam"]);
  });

  it("mirrors no rows-per-page until the ladder flag answers, so a stored 500 is never linked as 100", () => {
    seedStoredView(GROUPED_BY_OWNER, EMPTY_TABLE_COLLAPSED_GROUPS, 500);
    const navigation = createMemoryNavigation({ initialPath: BRANCHES_PATH });
    renderHook(() => useComposedGroupView(), {
      wrapper: providers(navigation.adapter, {
        useFeatureFlagEnabled: () => false,
        useFeatureFlagResolved: (key) =>
          key !== TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY,
      }),
    });

    const params = currentParams(navigation.getCurrentHref());
    expect(params.getAll(BRANCH_PAGE_SIZE_PARAM)).toEqual([]);
  });
});

function useComposedGroupView() {
  const view = useBranchViewState(PERSIST_KEY, true);
  const server = useUrlSyncedBranchServerState({
    remembered: view.remembered,
  });
  return { server, view };
}

function renderComposedAt(path: string) {
  globalThis.history.replaceState(null, "", path);
  return renderHook(() => useComposedGroupView(), {
    wrapper: providers(createMemoryNavigation({ initialPath: path }).adapter),
  });
}

function seedStoredView(
  storedGrouping: TableGroupingState,
  collapsedGroups: TableCollapsedGroups,
  pageSize?: number
) {
  localStorage.setItem(
    LIVE_VIEW_STORAGE_KEY,
    JSON.stringify({
      collapsedGroups,
      columnOrder: [],
      columnWidths: {},
      dateRange: "30d",
      grouping: storedGrouping,
      hiddenColumns: [],
      pageSize,
      sortDir: BranchSortDir.Desc,
      sortKey: BranchSortKey.LastActivity,
    })
  );
}

function linkedPath(entries: [string, string][]): string {
  return `${BRANCHES_PATH}?${new URLSearchParams(entries).toString()}`;
}

function currentParams(href: string): URLSearchParams {
  return new URL(href, "https://closedloop.local").searchParams;
}

function ownerFilter(owner: string): BranchFilters {
  return { ...DEFAULT_BRANCH_FILTERS, owners: [owner] };
}

function createStaleSearchSnapshotNavigation(initialPath: string) {
  const navigation = createMemoryNavigation({ initialPath });
  const staleParams = new URL(initialPath, "https://closedloop.local")
    .searchParams;
  return {
    ...navigation,
    adapter: {
      ...navigation.adapter,
      useSearchParamsSnapshot: () => staleParams,
    },
  };
}

function providers(
  adapter: ReturnType<typeof createMemoryNavigation>["adapter"],
  flags: FeatureFlagAdapter = createStaticFeatureFlagAdapter({
    enabledFlags: [TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY],
  })
) {
  return function Providers({ children }: { children: ReactNode }) {
    return (
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({
          orgId: "org_test",
          userId: TEST_USER_ID,
        })}
      >
        <FeatureFlagAdapterProvider adapter={flags}>
          <NavigationProvider adapter={adapter}>{children}</NavigationProvider>
        </FeatureFlagAdapterProvider>
      </AuthAdapterProvider>
    );
  };
}

function storedOf(view: ReturnType<typeof useBranchViewState>) {
  const { stored } = view.remembered.store;
  const { fields } = BRANCHES_REMEMBERED_VIEW;
  return {
    collapsedGroups: fields.collapsedGroups.parse(stored.collapsedGroups),
    grouping: fields.grouping.parse(stored.grouping),
  };
}
