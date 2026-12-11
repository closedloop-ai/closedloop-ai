import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { Priority } from "@repo/api/src/types/common";
import {
  type DocumentListPage,
  DocumentStatus,
  DocumentType,
  type FindDocumentsOptions,
  IssueStatus,
} from "@repo/api/src/types/document";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import type { TableFilters } from "@repo/app/documents/hooks/use-table-filters";
import { DOCUMENTS_INDEX_SEARCH_DEBOUNCE_MS } from "@repo/app/documents/lib/documents-index-paged-read";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useAssignedArtifactTree: vi.fn(),
  useDocumentsPage: vi.fn(),
  useSortParams: vi.fn(),
}));

vi.mock("@repo/app/projects/hooks/use-assigned-artifact-tree", () => ({
  useAssignedArtifactTree: mocks.useAssignedArtifactTree,
}));

vi.mock("@repo/app/documents/hooks/use-documents", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useDocumentsPage: mocks.useDocumentsPage,
}));

vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: mocks.useSortParams,
}));

import { useMyTasksListData } from "../use-my-tasks-list-data";

const NO_FILTERS: TableFilters = {
  assigneeIds: [],
  assignToMe: false,
  date: null,
  favoritesOnly: false,
  hideCompletedItems: false,
  priorities: [],
  statuses: [],
  tagIds: [],
};

function unsetPriorityTree(): ProjectTreeResponse {
  return {
    externalParents: [],
    nodes: [
      {
        root: {
          assignee: null,
          assigneeId: "user-1",
          createdAt: "2026-10-01T00:00:00.000Z",
          id: "root-1",
          name: "Unset priority issue",
          organizationId: "org-1",
          priority: null,
          projectId: null,
          slug: "ISS-1",
          sortOrder: 0,
          status: IssueStatus.Todo,
          subtype: "FEATURE",
          type: ArtifactType.Document,
          updatedAt: "2026-10-02T00:00:00.000Z",
        },
        children: [],
      },
    ],
    page: {
      limit: 50,
      offset: 0,
      ordering: ArtifactSectionOrdering.Vocabulary,
      total: 1,
    },
  } as unknown as ProjectTreeResponse;
}

function flatPage(overrides: Partial<DocumentListPage> = {}): DocumentListPage {
  return {
    hasMore: true,
    items: [
      {
        createdAt: "2026-10-01T00:00:00.000Z",
        id: "doc-1",
        name: "First PRD",
        priority: null,
        slug: "PRD-1",
        status: DocumentStatus.Draft,
        type: DocumentType.Prd,
        updatedAt: "2026-10-02T00:00:00.000Z",
      },
      {
        createdAt: "2026-09-01T00:00:00.000Z",
        id: "doc-2",
        name: "Second PRD",
        priority: Priority.High,
        slug: "PRD-2",
        status: DocumentStatus.Draft,
        type: DocumentType.Prd,
        updatedAt: "2026-09-02T00:00:00.000Z",
      },
    ],
    limit: 50,
    offset: 0,
    total: 9,
    ...overrides,
  } as unknown as DocumentListPage;
}

function flagWrapper(enabledFlags: readonly string[]) {
  const adapter = createStaticFeatureFlagAdapter({ enabledFlags });
  return ({ children }: Readonly<{ children: ReactNode }>) => (
    <FeatureFlagAdapterProvider adapter={adapter}>
      {children}
    </FeatureFlagAdapterProvider>
  );
}

type RenderOptions = {
  filterText?: string;
  filterCategory?: "all" | "documents" | "features" | "plans";
  groupBy?: GroupByMode;
  filters?: TableFilters;
  recency?: Pick<
    FindDocumentsOptions,
    "recencyDays" | "includeArchivedProjects"
  >;
};

function renderListData(options: RenderOptions = {}) {
  const {
    filterCategory = "all",
    filters = NO_FILTERS,
    filterText = "",
    groupBy = GroupByMode.None,
    recency = {},
  } = options;
  return renderHook(
    (props: { filterText: string }) =>
      useMyTasksListData({
        assigneeId: "user-1",
        filterCategory,
        filters,
        filterText: props.filterText,
        groupBy,
        isListView: true,
        isRecencyWindowActive: false,
        isRecencyWindowFlagReady: true,
        projects: [],
        recency,
        sortPersistenceKey: null,
      }),
    { initialProps: { filterText }, wrapper: flagWrapper([]) }
  );
}

function lastTreeOptions() {
  return mocks.useAssignedArtifactTree.mock.calls.at(-1)?.[1];
}

function lastFlatParams(): FindDocumentsOptions | undefined {
  return mocks.useDocumentsPage.mock.calls.at(-1)?.[0];
}

function isFlatReadEnabled(): boolean | undefined {
  return mocks.useDocumentsPage.mock.calls.at(-1)?.[1]?.enabled;
}

describe("useMyTasksListData", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: unsetPriorityTree(),
      isError: false,
      isLoading: false,
      refetch: vi.fn(),
    });
    mocks.useDocumentsPage.mockReturnValue({
      data: flatPage(),
      isError: false,
      isFetching: false,
      isLoading: false,
      refetch: vi.fn(),
    });
    mocks.useSortParams.mockReturnValue({
      clearPersistedSort: vi.fn(),
      clearSort: vi.fn(),
      setSort: vi.fn(),
      sortBy: null,
      sortDir: "asc",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("holds the typed term back from the tree read until it settles", () => {
    const { rerender } = renderListData();
    expect(lastTreeOptions()?.search).toBe("");

    rerender({ filterText: "m" });
    rerender({ filterText: "mi" });
    rerender({ filterText: "mig" });
    expect(lastTreeOptions()?.search).toBe("");

    act(() => {
      vi.advanceTimersByTime(DOCUMENTS_INDEX_SEARCH_DEBOUNCE_MS);
    });
    expect(lastTreeOptions()?.search).toBe("mig");
  });

  it("reports an unset priority honestly on the tree rows", () => {
    const { result } = renderListData();

    expect(result.current.documents[0]?.priority).toBeNull();
  });

  it("reports the flat tab's unset priority honestly", () => {
    const { result } = renderListData({ filterCategory: "documents" });

    expect(result.current.documents[0]?.priority).toBeNull();
  });

  it("surfaces the ordering the server named for the page", () => {
    const { result } = renderListData();

    expect(result.current.sectionOrdering).toBe(
      ArtifactSectionOrdering.Vocabulary
    );
  });

  it("surfaces the ordering the flat read's own response named", () => {
    mocks.useDocumentsPage.mockReturnValue({
      data: flatPage({ ordering: ArtifactSectionOrdering.RootFirst }),
      isError: false,
      isFetching: false,
      isLoading: false,
      refetch: vi.fn(),
    });

    const { result } = renderListData({ filterCategory: "features" });

    expect(result.current.sectionOrdering).toBe(
      ArtifactSectionOrdering.RootFirst
    );
  });
});

describe("useMyTasksListData — one read per tab, never both", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: unsetPriorityTree(),
      isError: false,
      isLoading: false,
      refetch: vi.fn(),
    });
    mocks.useDocumentsPage.mockReturnValue({
      data: flatPage(),
      isError: false,
      isFetching: false,
      isLoading: false,
      refetch: vi.fn(),
    });
    mocks.useSortParams.mockReturnValue({
      clearPersistedSort: vi.fn(),
      clearSort: vi.fn(),
      setSort: vi.fn(),
      sortBy: null,
      sortDir: "asc",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("draws a flat tab from the list read and leaves the tree unpaged", () => {
    const { result } = renderListData({ filterCategory: "documents" });

    expect(isFlatReadEnabled()).toBe(true);
    expect(lastTreeOptions()?.enabled).toBe(false);
    expect(result.current.documents.map((row) => row.id)).toEqual([
      "doc-1",
      "doc-2",
    ]);
    expect(result.current.treeData).toBeNull();
  });

  it("draws the All tab from the tree read and leaves the list read off", () => {
    const { result } = renderListData({ filterCategory: "all" });

    expect(isFlatReadEnabled()).toBe(false);
    expect(lastTreeOptions()?.enabled).toBe(true);
    expect(result.current.documents.map((row) => row.id)).toEqual(["root-1"]);
    expect(result.current.treeData).not.toBeNull();
  });

  it("narrows a flat tab to its own subtype on the wire", () => {
    renderListData({ filterCategory: "plans" });

    expect(lastFlatParams()?.types).toEqual([DocumentType.ImplementationPlan]);
    expect(lastFlatParams()?.assigneeId).toBe("user-1");
  });

  it("sends no type list at all for the All tab", () => {
    renderListData({ filterCategory: "all" });

    expect(lastFlatParams()?.types).toBeUndefined();
  });

  it("sends a flat tab's facet selection to the server", () => {
    renderListData({
      filterCategory: "features",
      filters: {
        ...NO_FILTERS,
        favoritesOnly: true,
        priorities: [Priority.High],
        statuses: [IssueStatus.Todo],
        tagIds: ["tag-1"],
      },
    });

    const params = lastFlatParams();
    expect(params?.status).toEqual([IssueStatus.Todo]);
    expect(params?.priority).toEqual([Priority.High]);
    expect(params?.tagIds).toEqual(["tag-1"]);
    expect(params?.favoritesOnly).toBe(true);
  });

  it("sends the recency window as this endpoint's own parameters", () => {
    renderListData({
      filterCategory: "documents",
      recency: { includeArchivedProjects: false, recencyDays: 90 },
    });

    const params = lastFlatParams();
    expect(params?.recencyDays).toBe(90);
    expect(params?.includeArchivedProjects).toBe(false);
    expect(params?.dateWindow).toBeUndefined();
  });

  it("pages a flat tab by row offset while it is ungrouped", () => {
    renderListData({ filterCategory: "documents" });

    const params = lastFlatParams();
    expect(params?.offset).toBe(0);
    expect(params?.limit).toBe(50);
    expect(params?.groupBy).toBeUndefined();
    expect(params?.pageIndex).toBeUndefined();
  });

  it("pages a grouped flat tab by section index and sends no row offset", () => {
    renderListData({
      filterCategory: "documents",
      groupBy: GroupByMode.Status,
    });

    const params = lastFlatParams();
    expect(params?.groupBy).toBe(ArtifactGroupByMode.Status);
    expect(params?.pageIndex).toBe(0);
    expect(params?.offset).toBeUndefined();
  });

  it("counts rows on a flat tab and root groups on the All tab", () => {
    const flat = renderListData({ filterCategory: "documents" });
    expect(flat.result.current.pagination.to).toBe(2);
    expect(flat.result.current.pagination.total).toBe(9);

    const all = renderListData({ filterCategory: "all" });
    expect(all.result.current.pagination.to).toBe(1);
    expect(all.result.current.pagination.total).toBe(1);
  });

  it("reports a flat read's failure as the row source's, not the tree's", () => {
    const refetch = vi.fn();
    mocks.useDocumentsPage.mockReturnValue({
      data: undefined,
      isError: true,
      isFetching: false,
      isLoading: false,
      refetch,
    });

    const { result } = renderListData({ filterCategory: "documents" });

    expect(result.current.isRowSourceError).toBe(true);
    result.current.refetchRowSource();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("reports a tree failure on the All tab and retries that read", () => {
    const refetch = vi.fn();
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: null,
      isError: true,
      isLoading: false,
      refetch,
    });

    const { result } = renderListData({ filterCategory: "all" });

    expect(result.current.isRowSourceError).toBe(true);
    result.current.refetchRowSource();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("reports the All tab's held previous page as an unsettled row source", () => {
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: unsetPriorityTree(),
      isError: false,
      isLoading: false,
      isPlaceholderData: true,
      refetch: vi.fn(),
    });

    const { result } = renderListData({ filterCategory: "all" });

    expect(result.current.documents.map((row) => row.id)).toEqual(["root-1"]);
    expect(result.current.isRowSourcePlaceholder).toBe(true);
  });

  it("reports the All tab settled once its page lands", () => {
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: unsetPriorityTree(),
      isError: false,
      isLoading: false,
      isPlaceholderData: false,
      refetch: vi.fn(),
    });

    const { result } = renderListData({ filterCategory: "all" });

    expect(result.current.isRowSourcePlaceholder).toBe(false);
  });

  it("never reports a flat tab unsettled from the tree read", () => {
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: unsetPriorityTree(),
      isError: false,
      isLoading: false,
      isPlaceholderData: true,
      refetch: vi.fn(),
    });

    const { result } = renderListData({ filterCategory: "documents" });

    expect(result.current.documents.map((row) => row.id)).toEqual([
      "doc-1",
      "doc-2",
    ]);
    expect(result.current.isRowSourcePlaceholder).toBe(false);
  });
});

describe("useMyTasksListData — the ordering reaches the server", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: unsetPriorityTree(),
      isError: false,
      isLoading: false,
      refetch: vi.fn(),
    });
    mocks.useDocumentsPage.mockReturnValue({
      data: flatPage(),
      isError: false,
      isFetching: false,
      isLoading: false,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  function withSort(sortBy: SortKey | null, sortDir: "asc" | "desc" = "asc") {
    mocks.useSortParams.mockReturnValue({
      clearPersistedSort: vi.fn(),
      clearSort: vi.fn(),
      setSort: vi.fn(),
      sortBy,
      sortDir,
    });
  }

  it("sends the active column to the tree read", () => {
    withSort(SortKey.Status, "desc");

    renderListData({ filterCategory: "all" });

    expect(lastTreeOptions()?.sort).toEqual({
      direction: AssignedTreeSortDirection.Desc,
      key: AssignedTreeSortKey.Status,
    });
  });

  it("sends the active column to the flat read", () => {
    withSort(SortKey.Priority);

    renderListData({ filterCategory: "features" });

    expect(lastFlatParams()?.sort).toEqual({
      direction: AssignedTreeSortDirection.Asc,
      key: AssignedTreeSortKey.Priority,
    });
  });

  it("sends no ordering for stackRank", () => {
    withSort(SortKey.StackRank);

    renderListData({ filterCategory: "features" });

    expect(lastFlatParams()?.sort).toBeUndefined();
    expect(lastTreeOptions()?.sort).toBeUndefined();
  });

  it("returns to the first page when the ordering changes", () => {
    mocks.useDocumentsPage.mockReturnValue({
      data: flatPage({ total: 200 }),
      isError: false,
      isFetching: false,
      isLoading: false,
      refetch: vi.fn(),
    });
    withSort(SortKey.Title);
    const { result, rerender } = renderListData({
      filterCategory: "documents",
    });

    act(() => {
      result.current.pagination.setPage(2);
    });
    expect(result.current.pagination.page).toBe(2);

    withSort(SortKey.Updated);
    rerender({ filterText: "" });

    expect(result.current.pagination.page).toBe(0);
  });
});
