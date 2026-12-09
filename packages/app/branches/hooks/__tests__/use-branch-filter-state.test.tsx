import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, renderHook } from "@testing-library/react";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { afterEach, describe, expect, test } from "vitest";
import { BRANCH_FILTER_PARAMS } from "../../lib/branch-filter-params";
import {
  type BranchFilters,
  BranchRowStatus,
  DEFAULT_BRANCH_FILTERS,
} from "../../lib/branch-row";
import type { BranchRememberedViewSource } from "../../lib/branches-remembered-view";
import { useUrlSyncedBranchServerState } from "../use-branch-filter-state";

const ownerFilter = (owner: string): BranchFilters => ({
  ...DEFAULT_BRANCH_FILTERS,
  statuses: [],
  owners: [owner],
  repos: [],
  sessionPresence: [],
});

const SESSIONS_OWNER_USER_ID = "019c24ff-4a67-74ae-bd2a-6f990ee13cca";

describe("useUrlSyncedBranchServerState cross-surface seeding", () => {
  afterEach(() => {
    globalThis.history.replaceState(null, "", "/");
  });

  test("seeds neither owners nor the page index from a Sessions URL", () => {
    globalThis.history.replaceState(
      null,
      "",
      `/acme/sessions?owner=${SESSIONS_OWNER_USER_ID}&page=5`
    );

    const { result } = renderBranchServerStateAt("/acme/branches");

    expect(result.current.page).toBe(0);
    expect(result.current.filters).toEqual(DEFAULT_BRANCH_FILTERS);
  });

  test("still restores owners and the page index from a Branches deep link", () => {
    globalThis.history.replaceState(
      null,
      "",
      "/acme/branches?owner=Alex&page=5"
    );

    const { result } = renderBranchServerStateAt("/acme/branches");

    expect(result.current.filters.owners).toEqual(["Alex"]);
    expect(result.current.page).toBe(4);
  });

  test("restores only Grid Table v2 page sizes from a Branches deep link", () => {
    globalThis.history.replaceState(null, "", "/acme/branches?pageSize=100");
    const valid = renderBranchServerStateAt("/acme/branches");

    expect(valid.result.current.pageSize).toBe(100);
    valid.unmount();

    globalThis.history.replaceState(null, "", "/acme/branches?pageSize=20");
    const invalid = renderBranchServerStateAt("/acme/branches");

    expect(invalid.result.current.pageSize).toBe(DEFAULT_TABLE_PAGE_SIZE);
  });

  test("persists v2 page-size changes and resets to the first page", () => {
    const navigation = createMemoryNavigation({
      initialPath: "/acme/branches?page=4",
    });
    const { result } = renderHook(() => useUrlSyncedBranchServerState(), {
      wrapper: navigationWrapper(navigation.adapter),
    });

    expect(result.current.page).toBe(3);

    act(() => {
      result.current.setPageSize(100);
    });

    expect(result.current.page).toBe(0);
    expect(result.current.pageSize).toBe(100);
    expect(navigation.getCurrentHref()).toBe("/acme/branches?pageSize=100");
  });

  test("keeps v2 page size on page and filter writes from a stale web search snapshot", () => {
    const navigation = createStaleSearchSnapshotNavigation("/acme/branches");
    const { result } = renderHook(() => useUrlSyncedBranchServerState(), {
      wrapper: navigationWrapper(navigation.adapter),
    });

    act(() => {
      result.current.setPageSize(100);
    });
    expect(navigation.getCurrentHref()).toBe("/acme/branches?pageSize=100");

    act(() => {
      result.current.setPage(1);
    });
    expect(navigation.getCurrentHref()).toBe(
      "/acme/branches?pageSize=100&page=2"
    );

    act(() => {
      result.current.handleFiltersChange(ownerFilter("Alex"));
    });
    expect(navigation.getCurrentHref()).toBe(
      "/acme/branches?owner=Alex&pageSize=100"
    );
  });

  test("mounts clean on the routerless desktop store after a filtered Sessions view", () => {
    globalThis.history.replaceState(
      null,
      "",
      `/acme/sessions?owner=${SESSIONS_OWNER_USER_ID}&page=5`
    );
    const navigation = createMemoryNavigation({
      initialPath: `/acme/sessions?owner=${SESSIONS_OWNER_USER_ID}&page=5`,
    });
    navigation.navigate("/acme/branches");

    const { result } = renderHook(() => useUrlSyncedBranchServerState(), {
      wrapper: navigationWrapper(navigation.adapter),
    });

    expect(result.current.page).toBe(0);
    expect(result.current.filters).toEqual(DEFAULT_BRANCH_FILTERS);
  });
});

describe("useUrlSyncedBranchServerState saved page size", () => {
  afterEach(() => {
    globalThis.history.replaceState(null, "", "/");
  });

  function renderAdoption(persistedPageSize: number, path = "/acme/branches") {
    const seen: number[] = [];
    const wrapper = ladderNavigationWrapper(
      createMemoryNavigation({ initialPath: path }).adapter,
      true
    );
    const rendered = renderHook(
      ({ isRestored }: { isRestored: boolean }) => {
        const state = useUrlSyncedBranchServerState({
          remembered: useFakeRemembered(isRestored, persistedPageSize),
        });
        seen.push(state.pageSize);
        return state;
      },
      { initialProps: { isRestored: false }, wrapper }
    );
    return { ...rendered, seen };
  }

  test("carries the saved page size on the very first restored render", () => {
    const { rerender, seen, result } = renderAdoption(500);

    seen.length = 0;
    rerender({ isRestored: true });

    expect(seen[0]).toBe(500);
    expect(seen).not.toContain(DEFAULT_TABLE_PAGE_SIZE);
    expect(result.current.pageSize).toBe(500);
  });

  test("lets an explicit ?pageSize= outrank the saved view", () => {
    globalThis.history.replaceState(null, "", "/acme/branches?pageSize=50");
    const { rerender, result } = renderAdoption(
      500,
      "/acme/branches?pageSize=50"
    );

    rerender({ isRestored: true });

    expect(result.current.pageSize).toBe(50);
  });

  test("never reverts a choice the reader made after the view restored", () => {
    const { rerender, result } = renderAdoption(500);

    rerender({ isRestored: true });
    act(() => {
      result.current.setPageSize(50);
    });
    rerender({ isRestored: true });

    expect(result.current.pageSize).toBe(50);
  });

  test("lets an applied saved view restate the size the link stated", () => {
    const path = "/acme/branches?pageSize=50";
    globalThis.history.replaceState(null, "", path);
    const navigation = createMemoryNavigation({ initialPath: path });
    const { rerender, result } = renderHook(
      ({ isRestored }: { isRestored: boolean }) =>
        useUrlSyncedBranchServerState({
          remembered: useFakeRemembered(isRestored, 25),
        }),
      {
        initialProps: { isRestored: false },
        wrapper: ladderNavigationWrapper(navigation.adapter, true),
      }
    );

    rerender({ isRestored: true });
    expect(result.current.pageSize).toBe(50);

    act(() => {
      result.current.handleFiltersChange(DEFAULT_BRANCH_FILTERS, 100);
    });

    expect(result.current.pageSize).toBe(100);

    expect(navigation.getCurrentHref()).toContain("pageSize=100");
  });

  test("leaves the stated size alone on a plain facet change", () => {
    const path = "/acme/branches?pageSize=50";
    globalThis.history.replaceState(null, "", path);
    const navigation = createMemoryNavigation({ initialPath: path });
    const { result } = renderHook(
      () =>
        useUrlSyncedBranchServerState({
          remembered: useFakeRemembered(true),
        }),
      { wrapper: ladderNavigationWrapper(navigation.adapter, true) }
    );

    act(() => {
      result.current.handleFiltersChange({
        ...DEFAULT_BRANCH_FILTERS,
        statuses: [BranchRowStatus.Open],
      });
    });

    expect(result.current.pageSize).toBe(50);
    expect(navigation.getCurrentHref()).toContain("pageSize=50");
  });

  test("applies a large rung the reader selects", () => {
    const { result } = renderAdoption(DEFAULT_TABLE_PAGE_SIZE);

    act(() => {
      result.current.setPageSize(250);
    });

    expect(result.current.pageSize).toBe(250);
  });

  test("restores a large rung from a deep link, and degrades it once the gate closes", () => {
    const path = "/acme/branches?pageSize=500";
    globalThis.history.replaceState(null, "", path);
    const open = renderHook(() => useUrlSyncedBranchServerState(), {
      wrapper: ladderNavigationWrapper(
        createMemoryNavigation({ initialPath: path }).adapter,
        true
      ),
    });

    expect(open.result.current.pageSize).toBe(500);
    open.unmount();

    const closed = renderHook(() => useUrlSyncedBranchServerState(), {
      wrapper: ladderNavigationWrapper(
        createMemoryNavigation({ initialPath: path }).adapter,
        false
      ),
    });

    expect(closed.result.current.pageSize).toBe(100);
  });

  test("mirrors no size the closed ladder resolved down from the stored one", () => {
    const navigation = createMemoryNavigation({
      initialPath: "/acme/branches",
    });
    renderHook(
      () =>
        useUrlSyncedBranchServerState({
          remembered: useFakeRemembered(true, 500),
        }),
      { wrapper: ladderNavigationWrapper(navigation.adapter, false) }
    );
    expect(navigation.getCurrentHref()).not.toContain("pageSize");
  });

  test("holds the read gate closed until the named view's arrangement has landed", () => {
    const path = "/acme/branches";
    globalThis.history.replaceState(null, "", path);
    const wrapper = ladderNavigationWrapper(
      createMemoryNavigation({ initialPath: path }).adapter,
      true
    );
    const { rerender, result } = renderHook(
      ({ isArrangementSettled }: { isArrangementSettled: boolean }) =>
        useUrlSyncedBranchServerState({
          isArrangementSettled,
          remembered: useFakeRemembered(true),
        }),
      { initialProps: { isArrangementSettled: false }, wrapper }
    );

    expect(result.current.isReadReady).toBe(false);

    rerender({ isArrangementSettled: true });
    expect(result.current.isReadReady).toBe(true);
  });

  test("treats an omitted arrangement signal as nothing to wait for", () => {
    const path = "/acme/branches";
    globalThis.history.replaceState(null, "", path);
    const { result } = renderHook(
      () =>
        useUrlSyncedBranchServerState({
          remembered: useFakeRemembered(true),
        }),
      {
        wrapper: ladderNavigationWrapper(
          createMemoryNavigation({ initialPath: path }).adapter,
          true
        ),
      }
    );

    expect(result.current.isReadReady).toBe(true);
  });
});

function ladderNavigationWrapper(
  adapter: ReturnType<typeof createMemoryNavigation>["adapter"],
  extendedLadderEnabled: boolean
) {
  return function LadderNavigationWrapper({
    children,
  }: {
    children: ReactNode;
  }) {
    return (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: extendedLadderEnabled
            ? [TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY]
            : [],
        })}
      >
        <NavigationProvider adapter={adapter}>{children}</NavigationProvider>
      </FeatureFlagAdapterProvider>
    );
  };
}

describe("Branches tag filtering on a host whose source serves no tags", () => {
  const TAG_ID = "tag-a";
  const TAG_LINK = `/acme/branches?${BRANCH_FILTER_PARAMS.tags}=${TAG_ID}`;
  const tagSelection = (): BranchFilters => ({
    ...DEFAULT_BRANCH_FILTERS,
    tags: [TAG_ID],
  });

  test.each([
    [false, 0],
    [true, 1],
  ] as const)(
    "applies an applied selection only when tagsSupported is %s",
    (tagsSupported, expectedSelected) => {
      const navigation = createMemoryNavigation({
        initialPath: "/acme/branches",
      });
      const { result } = renderHook(
        () => useUrlSyncedBranchServerState(undefined, tagsSupported),
        { wrapper: navigationWrapper(navigation.adapter) }
      );

      act(() => {
        result.current.handleFiltersChange(tagSelection());
      });

      expect(result.current.filters.tags).toHaveLength(expectedSelected);
      expect(
        navigation.getCurrentHref().includes(`${BRANCH_FILTER_PARAMS.tags}=`)
      ).toBe(tagsSupported);
    }
  );

  test.each([
    [false, 0],
    [true, 1],
  ] as const)(
    "keeps the producer request's tag selection only when tagsSupported is %s",
    (tagsSupported, expectedSelected) => {
      const { result } = renderHook(
        () => useUrlSyncedBranchServerState(undefined, tagsSupported),
        {
          wrapper: navigationWrapper(
            createMemoryNavigation({ initialPath: TAG_LINK }).adapter
          ),
        }
      );

      expect(result.current.filters.tags).toHaveLength(expectedSelected);

      act(() => {
        result.current.handleFiltersChange(tagSelection());
      });

      expect(result.current.filters.tags).toHaveLength(expectedSelected);
    }
  );

  test("a page change after opening a tag link writes no tag the list ignores", () => {
    const navigation = createMemoryNavigation({ initialPath: TAG_LINK });
    const { result } = renderHook(
      () => useUrlSyncedBranchServerState(undefined, false),
      { wrapper: navigationWrapper(navigation.adapter) }
    );

    act(() => {
      result.current.setPage(1);
    });

    expect(navigation.getCurrentHref()).not.toContain(
      `${BRANCH_FILTER_PARAMS.tags}=`
    );
  });
});

function renderBranchServerStateAt(path: string) {
  return renderHook(() => useUrlSyncedBranchServerState(), {
    wrapper: navigationWrapper(
      createMemoryNavigation({ initialPath: path }).adapter
    ),
  });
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

function navigationWrapper(
  adapter: ReturnType<typeof createMemoryNavigation>["adapter"]
) {
  return function NavigationWrapper({ children }: { children: ReactNode }) {
    return (
      <NavigationProvider adapter={adapter}>{children}</NavigationProvider>
    );
  };
}

/**
 * ISS-13102 (operator ruling, 2026-10-26): Branches has no search box, so a
 * bookmarked `?search=` link loads unfiltered.
 */
describe("ISS-13102 a retired ?search= link loads unfiltered", () => {
  const SEARCH_URL = "/acme/branches?owner=Alex&search=feature";

  function mountServer() {
    const navigation = createMemoryNavigation({ initialPath: SEARCH_URL });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <NavigationProvider adapter={navigation.adapter}>
          {children}
        </NavigationProvider>
      </FeatureFlagAdapterProvider>
    );
    const { result } = renderHook(() => useUrlSyncedBranchServerState(), {
      wrapper,
    });
    return { navigation, result };
  }

  test("AC2-1 the term narrows nothing", () => {
    expect(mountServer().result.current.filters).toEqual({
      ...DEFAULT_BRANCH_FILTERS,
      owners: ["Alex"],
    });
  });
});

function useFakeRemembered(
  isRestored: boolean,
  persistedPageSize?: number
): BranchRememberedViewSource {
  const [written, setWritten] = useState<Record<string, unknown>>({});
  const write = useCallback(
    (patch: Record<string, unknown>) =>
      setWritten((previous) => ({ ...previous, ...patch })),
    []
  );
  const stored = useMemo(
    () =>
      isRestored && persistedPageSize !== undefined
        ? { pageSize: persistedPageSize, ...written }
        : written,
    [isRestored, persistedPageSize, written]
  );
  return useMemo(
    () => ({
      applyArrangement: () => undefined,
      store: { isReady: isRestored, stored, write },
    }),
    [isRestored, stored, write]
  );
}
