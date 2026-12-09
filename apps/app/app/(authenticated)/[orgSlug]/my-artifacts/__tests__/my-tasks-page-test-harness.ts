import type { DocumentListPage } from "@repo/api/src/types/document";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import type { TableViewMode } from "@repo/design-system/components/ui/table-view-menu";
import { useState } from "react";
import { type Mock, vi } from "vitest";

export const CLERK_USER_ID = "user_clerk_my_tasks";

/**
 * Return type is explicit, not inferred: `refetch` defaults to `vi.fn()`, and
 * letting that widen to `@vitest/spy`'s `Mock` makes the exported signature
 * unnameable outside this package (TS2742).
 */
export type DocsResult = {
  data:
    | {
        items: unknown[];
        total: number;
        limit: number;
        offset: number;
        hasMore: boolean;
      }
    | undefined;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  refetch: () => void;
};

export function docsResult(
  overrides: {
    data?: unknown[];
    isLoading?: boolean;
    isFetching?: boolean;
    isError?: boolean;
    total?: number;
    hasMore?: boolean;
    offset?: number;
    refetch?: () => void;
  } = {}
): DocsResult {
  const items = overrides.data ?? [];
  const isPending = overrides.isLoading ?? false;
  return {
    data: isPending
      ? undefined
      : {
          items,
          total: overrides.total ?? items.length,
          limit: 500,
          offset: overrides.offset ?? 0,
          hasMore: overrides.hasMore ?? false,
        },
    isLoading: isPending,
    isFetching: overrides.isFetching ?? false,
    isError: overrides.isError ?? false,
    refetch: overrides.refetch ?? vi.fn(),
  };
}

export function buildDocumentListPage(
  overrides: Partial<DocumentListPage>
): DocumentListPage {
  return {
    items: [],
    total: 0,
    limit: 50,
    offset: 0,
    hasMore: false,
    ...overrides,
  };
}

export type MyTasksDataMocks = {
  enabledFeatureFlags: Set<string>;
  useProjects: Mock;
  useAssignedArtifactTree: Mock;
  useFeatureFlagEnabled: Mock;
  useFeatureFlagsLoaded: Mock;
  usePostHogDistinctId: Mock;
  useUser: Mock;
  useUpdateDocument: Mock;
  useFavoriteArtifacts: Mock;
  useProjectFilters: Mock;
  useFilterCurrentUser: Mock;
  useDeleteRowItem: Mock;
  useOrgUsersAsPopoverUsers: Mock;
  useScrollRestore: Mock;
  isDocumentRowItem: Mock;
  refetchAssignedArtifactTree: Mock;
};

export type MyTasksPageMocks = MyTasksDataMocks & {
  useGroupBy: Mock;
  useColumnVisibility: Mock;
  useLocalStorageState: Mock;
  useMyTasksRememberedView: Mock;
  useViewStatePersistence: Mock;
};

export function setBaseMocks(mocks: MyTasksPageMocks) {
  setBaseDataMocks(mocks);
  mocks.useGroupBy.mockReturnValue({ groupBy: "none", setGroupBy: vi.fn() });
  mocks.useColumnVisibility.mockReturnValue({
    visibility: {},
    userVisibility: {},
    toggleColumn: vi.fn(),
  });
  mocks.useLocalStorageState.mockReturnValue(["list", vi.fn()]);
  mocks.useMyTasksRememberedView.mockImplementation(
    fakeMyTasksRememberedView("list")
  );
  mocks.useViewStatePersistence.mockReturnValue(["", vi.fn(), vi.fn()]);
}

export function setBaseDataMocks(mocks: MyTasksDataMocks) {
  mocks.useProjects.mockReturnValue({ data: [], isLoading: false });
  mocks.useAssignedArtifactTree.mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    refetch: mocks.refetchAssignedArtifactTree,
  });
  mocks.useFeatureFlagEnabled.mockImplementation((key: string) =>
    mocks.enabledFeatureFlags.has(key)
  );
  mocks.useFeatureFlagsLoaded.mockReturnValue(true);
  mocks.usePostHogDistinctId.mockReturnValue(CLERK_USER_ID);
  mocks.useUser.mockReturnValue({
    user: { id: CLERK_USER_ID },
    isLoaded: true,
  });
  mocks.useUpdateDocument.mockReturnValue({ mutate: vi.fn() });
  mocks.useFavoriteArtifacts.mockReturnValue({ data: [] });
  mocks.useProjectFilters.mockReturnValue({
    rootItems: [],
    isAnyFilterActive: false,
    applyFilters: (items: unknown[]) => items,
    clearAllFilters: vi.fn(),
    clearPersistedFilters: vi.fn(),
    canSelectUnknownStatus: true,
    filters: {
      assigneeIds: [],
      assignToMe: false,
      date: null,
      favoritesOnly: false,
      hideCompletedItems: false,
      priorities: [],
      statuses: [],
      tagIds: [],
    },
  });
  mocks.useFilterCurrentUser.mockReturnValue(null);
  mocks.useDeleteRowItem.mockReturnValue(vi.fn());
  mocks.useOrgUsersAsPopoverUsers.mockReturnValue([]);
  mocks.useScrollRestore.mockReturnValue({ clearPosition: vi.fn() });
  mocks.isDocumentRowItem.mockReturnValue(false);
}

export type ServerPagedTreeResult = {
  data: {
    externalParents: unknown[];
    nodes: {
      root: Record<string, unknown>;
      children: unknown[];
    }[];
    page: {
      limit: number;
      offset: number;
      rowsBefore: number;
      total: number;
    };
  };
  isError: boolean;
  isLoading: boolean;
  refetch: () => void;
};

export function serverPagedTreeResult(
  nodeCount: number,
  overrides: {
    total?: number;
    limit?: number;
    offset?: number;
    rowsBefore?: number;
    refetch?: () => void;
  } = {}
): ServerPagedTreeResult {
  const nodes = Array.from({ length: nodeCount }, (_unused, index) => ({
    root: {
      assignee: null,
      assigneeId: "user-1",
      createdAt: "2026-10-01T00:00:00.000Z",
      id: `root-${index}`,
      name: `Root ${index}`,
      priority: null,
      projectId: null,
      slug: `ISS-${index}`,
      sortOrder: index,
      status: "TODO",
      subtype: "FEATURE",
      type: "DOCUMENT",
      updatedAt: "2026-10-02T00:00:00.000Z",
    },
    children: [],
  }));
  return {
    data: {
      externalParents: [],
      nodes,
      page: {
        limit: overrides.limit ?? 50,
        offset: overrides.offset ?? 0,
        rowsBefore: overrides.rowsBefore ?? 0,
        total: overrides.total ?? nodeCount,
      },
    },
    isError: false,
    isLoading: false,
    refetch: overrides.refetch ?? vi.fn(),
  };
}

export function fakeMyTasksRememberedView(viewMode: TableViewMode) {
  return function useFakeMyTasksRememberedView() {
    const [value, setValue] = useState<{
      search: string;
      tab: FilterCategory;
      viewMode: TableViewMode;
    }>({ search: "", tab: "all", viewMode });
    return {
      isReady: true,
      reset: () => setValue((previous) => ({ ...previous, viewMode: "list" })),
      search: value.search,
      setSearch: (search: string) =>
        setValue((previous) => ({ ...previous, search })),
      setTab: (tab: FilterCategory) =>
        setValue((previous) => ({ ...previous, tab })),
      setViewMode: (next: TableViewMode) =>
        setValue((previous) => ({ ...previous, viewMode: next })),
      value,
    };
  };
}
