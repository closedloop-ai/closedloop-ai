// @vitest-environment jsdom

import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import { DocumentType } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_CAPABILITY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_PARAM } from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { ISSUE_PROJECT_COLUMN_ID } from "@repo/app/artifacts/components/artifact-list-model";
import { documentCustomFieldColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import type { DocumentsKeysetViewState } from "@repo/app/documents/lib/documents-keyset-query";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { EMPTY_TABLE_COLLAPSED_GROUPS } from "@repo/app/shared/lib/table-collapsed-groups";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { TableDatePreset } from "@repo/design-system/components/ui/filter-popover";
import {
  resolveLegalTablePageSize,
  TABLE_PAGE_SIZE_OPTIONS,
} from "@repo/design-system/components/ui/table-page-size-select";
import type { QueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useIssuesIndexRead } from "../use-issues-index-read";

const mocks = vi.hoisted(() => {
  const facetAnswers: {
    builtInFacets: FacetAnswer;
    customFacets: FacetAnswer;
  } = { builtInFacets: "answer", customFacets: "answer" };
  return {
    get: vi.fn(),
    useTablePageSizeOptions: vi.fn(),
    enabledFlags: new Set<string>(),
    flagReady: true,
    firstPageTotal: 3 as number | undefined,
    ...facetAnswers,
  };
});
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagGate: (key: string) => ({
    enabled: mocks.flagReady && mocks.enabledFlags.has(key),
    // The summary flag reads settled; IL-19's hold is pinned beside this suite.
    isReady: mocks.flagReady || key === ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY,
  }),
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: mocks.get }),
}));
vi.mock("@repo/app/shared/hooks/use-table-page-size-options", () => ({
  useTablePageSizeOptions: mocks.useTablePageSizeOptions,
}));
vi.mock("@repo/app/shared/hooks/use-view-state-persistence", () => ({
  useViewStatePersistence: (_key: string | null, value: unknown) => [
    value,
    vi.fn(),
    vi.fn(),
  ],
}));

const PAGE_SIZE = TABLE_PAGE_SIZE_OPTIONS[0];
const REMEMBERED_DEFAULT_PAGE_SIZE = {
  isReady: true,
  setPageSize: vi.fn(),
  value: { pageSize: PAGE_SIZE },
};
const PAGE_INFO = {
  capability: LIST_PAGE_CAPABILITY,
  limit: PAGE_SIZE,
  now: "2026-11-17T00:00:00.000Z",
};
const NEXT_CURSOR = "cursor-after-page-1";
type FacetAnswer = "answer" | "hold" | "fail";
const CUSTOM_FACET_FIELD = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}1d2e3f40-5a6b-4c7d-8e9f-0a1b2c3d4e5f`;
const CUSTOM_FACETS = {
  [CUSTOM_FACET_FIELD]: {
    availability: BranchListFacetAvailability.Complete,
    options: [{ value: "opt-1", count: 12 }],
  },
};
const FACETS = {
  [DocumentListField.Owner]: {
    availability: BranchListFacetAvailability.Complete,
    options: [{ value: "user-1", count: 9000 }],
  },
};
const CUSTOM_FIELD_ID = "0b9f2c7e-6a43-4f7e-9d2b-3c1f5e8a7d10";
const CUSTOM_OPTION_ID = "5d1c7a2e-2b8f-4c6d-a9e3-7f4b1c2d3e4f";
const PROJECT_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

const TIED_UPDATED_AT = new Date("2026-11-01T00:00:00.000Z");
const first = createMockDocument({
  id: "issue-1",
  type: DocumentType.Feature,
  updatedAt: TIED_UPDATED_AT,
});
const second = createMockDocument({
  id: "issue-2",
  type: DocumentType.Feature,
  updatedAt: TIED_UPDATED_AT,
});
const third = createMockDocument({
  id: "issue-3",
  type: DocumentType.Feature,
  updatedAt: TIED_UPDATED_AT,
});

function viewState(
  overrides: Partial<DocumentsKeysetViewState> = {}
): DocumentsKeysetViewState {
  return {
    artifactKind: ArtifactKind.Issue,
    filters: initialArtifactFilters,
    extensionFilters: {},
    groupBy: "none",
    secondaryGroupBy: "none",
    sortBy: null,
    sortDir: "asc",
    currentUserId: "user-1",
    facetFields: [],
    collapsedGroups: EMPTY_TABLE_COLLAPSED_GROUPS,
    showEmptyGroups: false,
    showEmptySubgroups: false,
    groupOrder: "custom",
    secondaryGroupOrder: "asc",
    layout: "list",
    ...overrides,
  };
}

function renderRead(
  keysetState: DocumentsKeysetViewState | undefined,
  filterSurfaceOpen = false,
  queryClient = createTestQueryClient()
) {
  return renderHook(
    ({
      keyset,
      filterOpen,
    }: {
      keyset: DocumentsKeysetViewState | undefined;
      filterOpen: boolean;
    }) =>
      useIssuesIndexRead({
        filterSurfaceOpen: filterOpen,
        keysetState: keyset,
        onKeysetStateChange: vi.fn(),
        recencyDays: undefined,
        remembered: REMEMBERED_DEFAULT_PAGE_SIZE,
        scrollContainer: null,
        scrollRestoreKey: "org-1:issues-index-scroll",
        viewKey: "org-1:issues-index",
      }),
    {
      initialProps: { keyset: keysetState, filterOpen: filterSurfaceOpen },
      wrapper: createWrapperWithClient(queryClient),
    }
  );
}

function requests(): URLSearchParams[] {
  return mocks.get.mock.calls.map(
    ([path]) => new URL(String(path), "https://api.test").searchParams
  );
}

function expression(params: URLSearchParams) {
  return JSON.parse(params.get(LIST_QUERY_EXPRESSION_PARAM) ?? "{}");
}

function filterFields(params: URLSearchParams): string[] {
  return (expression(params).filters ?? []).map(
    (clause: { field: string }) => clause.field
  );
}

function unboundedRequests(): string[] {
  if (requests().length === 0) {
    return ["no request was issued"];
  }
  return requests().flatMap((params) => {
    const limit = Number(params.get("limit"));
    const bounded =
      params.get("pageMode") === ListPageMode.Keyset &&
      limit > 0 &&
      limit <= PAGE_SIZE &&
      !params.has("offset") &&
      params.getAll("types").join(",") === DocumentType.Feature;
    return bounded ? [] : [params.toString()];
  });
}

beforeEach(() => {
  mocks.enabledFlags = new Set([CONTINUOUS_SCROLL_LISTS_FLAG_KEY]);
  mocks.flagReady = true;
  mocks.firstPageTotal = 3;
  mocks.builtInFacets = "answer";
  mocks.customFacets = "answer";
  mocks.useTablePageSizeOptions.mockImplementation((requested: number) => ({
    isExtendedLadderEnabled: false,
    isReady: true,
    options: TABLE_PAGE_SIZE_OPTIONS,
    pageSize: resolveLegalTablePageSize(requested, TABLE_PAGE_SIZE_OPTIONS),
  }));
  mocks.get.mockReset();
  mocks.get.mockImplementation((path: string) => {
    const params = new URL(path, "https://api.test").searchParams;
    if (params.get("includeTotal") === "true") {
      return Promise.resolve({
        items: [first, second],
        total: Number(params.get("limit")) + 1,
        limit: Number(params.get("limit")),
        offset: Number(params.get("offset") ?? 0),
        hasMore: true,
        appliedTypes: [DocumentType.Feature],
      });
    }
    if (params.get("pageMode") !== ListPageMode.Keyset) {
      return Promise.resolve([first, second, third]);
    }
    if (params.get("limit") === "1") {
      const custom = params.has("facetFields");
      const answer = custom ? mocks.customFacets : mocks.builtInFacets;
      if (answer === "hold") {
        return new Promise(() => undefined);
      }
      if (answer === "fail") {
        return Promise.reject(new Error("facet read failed"));
      }
      if (custom) {
        return Promise.resolve({
          items: [],
          hasMore: false,
          facets: CUSTOM_FACETS,
          pageInfo: PAGE_INFO,
        });
      }
    }
    if (params.get("view") === ListPageView.Groups) {
      return Promise.resolve({
        groups: [
          { key: "todo", count: 9000 },
          { key: null, count: 4384 },
        ],
        total: 13_384,
        pageInfo: PAGE_INFO,
      });
    }
    if (params.get("groupKey") !== null) {
      return Promise.resolve({
        items: [],
        hasMore: false,
        pageInfo: PAGE_INFO,
      });
    }
    return Promise.resolve(
      params.get("cursor") === NEXT_CURSOR
        ? { items: [second, third], hasMore: false, pageInfo: PAGE_INFO }
        : {
            items: [first, second],
            hasMore: true,
            nextCursor: NEXT_CURSOR,
            ...(mocks.firstPageTotal === undefined
              ? {}
              : { total: mocks.firstPageTotal }),
            facets: FACETS,
            pageInfo: PAGE_INFO,
          }
    );
  });
});

describe("ISS-13707 AC-1 AC-2 flat Issues read", () => {
  it("AC-2 reads one bounded keyset page of Issues, never the whole population", async () => {
    const { result } = renderRead(viewState());
    await waitFor(() =>
      expect(result.current.documents.map(({ id }) => id)).toEqual([
        first.id,
        second.id,
      ])
    );
    expect(unboundedRequests()).toEqual([]);
    expect(result.current.pagination).toBeUndefined();
    expect(result.current.paged?.pagedSource.hasMore).toBe(true);
    expect(result.current.paged?.pagedSource.total).toBe(3);
    expect(result.current.paged?.pagedSource.restoreKey).toBe(
      "org-1:issues-index-scroll"
    );
    expect(result.current.paged?.summaryListQuery.scope).toEqual({
      types: [DocumentType.Feature],
    });
  });

  it("AC-1 AC-2 loads the next page by cursor and keeps a sort tie's rows once, in server order", async () => {
    const { result } = renderRead(
      viewState({ sortBy: "updated", sortDir: "desc" })
    );
    await waitFor(() => expect(result.current.documents).toHaveLength(2));
    act(() => result.current.paged?.pagedSource.loadMore());
    await waitFor(() =>
      expect(result.current.documents.map(({ id }) => id)).toEqual([
        first.id,
        second.id,
        third.id,
      ])
    );
    const pageTwo = requests().find(
      (params) => params.get("cursor") === NEXT_CURSOR
    );
    expect(pageTwo).toBeDefined();
    expect(expression(pageTwo ?? new URLSearchParams()).sorts).toEqual([
      { field: DocumentListField.Updated, direction: "desc" },
    ]);
    expect(result.current.paged?.pagedSource.hasMore).toBe(false);
    expect(unboundedRequests()).toEqual([]);
  });

  it("AC-2 issues no read until the list has reported its controls", () => {
    const { result } = renderRead(undefined);
    expect(result.current.isLoading).toBe(true);
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it.each([
    ["name", DocumentListField.Title],
    ["owner", DocumentListField.Owner],
    ["status", DocumentListField.StatusRoot],
    ["priority", DocumentListField.Priority],
    ["stackRank", DocumentListField.StackRank],
    [ISSUE_PROJECT_COLUMN_ID, DocumentListField.Project],
    ["tags", DocumentListField.Tags],
  ])("AC-2 sends the %s sort to the server", async (sortBy, field) => {
    renderRead(viewState({ sortBy, sortDir: "asc" }));
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(unboundedRequests()).toEqual([]);
    expect(expression(requests()[0]).sorts).toEqual([
      { field, direction: "asc" },
    ]);
  });

  it("AC-2 sends a custom-field sort to the server as its list field", async () => {
    renderRead(
      viewState({ sortBy: documentCustomFieldColumnId(CUSTOM_FIELD_ID) })
    );
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(unboundedRequests()).toEqual([]);
    expect(expression(requests()[0]).sorts).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${CUSTOM_FIELD_ID}`,
        direction: "asc",
      },
    ]);
  });

  it("AC-2 Q-3 sends no sort clause for Comments, which the server cannot order by", async () => {
    renderRead(viewState({ sortBy: "comments", sortDir: "desc" }));
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(unboundedRequests()).toEqual([]);
    expect(expression(requests()[0])).not.toHaveProperty("sorts");
  });

  it("AC-2 sends built-in, Project and custom-field filters to the server", async () => {
    const customColumn = documentCustomFieldColumnId(CUSTOM_FIELD_ID);
    renderRead(
      viewState({
        filters: { ...initialArtifactFilters, statuses: ["todo"] },
        extensionFilters: {
          [ISSUE_PROJECT_COLUMN_ID]: { selectedValues: [PROJECT_ID] },
          [customColumn]: { selectedValues: [CUSTOM_OPTION_ID] },
        },
      })
    );
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(unboundedRequests()).toEqual([]);
    const fields = expression(requests()[0]).filters.map(
      (clause: { field: string }) => clause.field
    );
    expect(fields).toEqual(
      expect.arrayContaining([
        DocumentListField.StatusKey,
        DocumentListField.Project,
        `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${CUSTOM_FIELD_ID}`,
      ])
    );
  });

  it("AC-2 scopes Mine to the issue's owner and waits for the owner's id", async () => {
    const mine = { ...initialArtifactFilters, mineOnly: true };
    const { rerender } = renderRead(
      viewState({ filters: mine, currentUserId: "" })
    );
    expect(mocks.get).not.toHaveBeenCalled();
    rerender({ keyset: viewState({ filters: mine }), filterOpen: false });
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    for (const params of requests()) {
      expect(params.get("assigneeId")).toBe("user-1");
      expect(params.get("createdById")).toBeNull();
    }
  });
});

describe("ISS-13707 AC-2 AC-10 grouped and board Issues read", () => {
  it.each([
    ["status", "list", DocumentListField.StatusRoot],
    ["owner", "list", DocumentListField.Owner],
    ["priority", "list", DocumentListField.Priority],
    [
      documentCustomFieldColumnId(CUSTOM_FIELD_ID),
      "list",
      `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${CUSTOM_FIELD_ID}`,
    ],
    ["status", "board", DocumentListField.StatusRoot],
  ] as const)(
    "reads Groups → %s (%s layout) as bounded keyset headers",
    async (groupBy, layout, field) => {
      const { result } = renderRead(viewState({ groupBy, layout }));
      await waitFor(() =>
        expect(result.current.paged?.pagedSource.groups).toEqual([
          { key: "todo", count: 9000 },
          { key: null, count: 4384 },
        ])
      );
      const groupsRequest = requests().find(
        (params) => params.get("view") === ListPageView.Groups
      );
      expect(groupsRequest?.get("groupBy")).toBe(field);
      expect(unboundedRequests()).toEqual([]);
      expect(result.current.paged?.groupReader).toBeDefined();
      expect(result.current.paged?.pagedSource.total).toBe(13_384);
    }
  );

  it("AC-10 sends a served secondary grouping on the same request", async () => {
    renderRead(viewState({ groupBy: "status", secondaryGroupBy: "owner" }));
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    const groupsRequest = requests().find(
      (params) => params.get("view") === ListPageView.Groups
    );
    expect(groupsRequest?.get("secondaryGroupBy")).toBe(
      DocumentListField.Owner
    );
    expect(unboundedRequests()).toEqual([]);
  });
});

describe("ISS-14310 Group by Project reads the keyset groups", () => {
  it.each([
    [
      "Group by Project",
      viewState({ groupBy: ISSUE_PROJECT_COLUMN_ID }),
      (p: URLSearchParams) => p.get("groupBy") === DocumentListField.Project,
    ],
    [
      "Project as the secondary grouping",
      viewState({
        groupBy: "status",
        secondaryGroupBy: ISSUE_PROJECT_COLUMN_ID,
      }),
      (p: URLSearchParams) =>
        p.get("secondaryGroupBy") === DocumentListField.Project,
    ],
  ] as const)(
    "reads %s through the bounded keyset reader, never the whole population",
    async (_name, state, carries) => {
      const { result } = renderRead(state);
      await waitFor(() => expect(result.current.paged).toBeDefined());
      await waitFor(() => expect(requests().some(carries)).toBe(true));
      expect(result.current.pagination).toBeUndefined();
      expect(unboundedRequests()).toEqual([]);
    }
  );
});

describe("ISS-13707 AC-4 continuous-scroll-lists off", () => {
  beforeEach(() => {
    mocks.enabledFlags = new Set();
  });

  it("AC-4 keeps the default view's bounded offset page and page-number footer, with no population read", async () => {
    const { result, rerender } = renderRead(viewState());
    await waitFor(() => expect(result.current.pagination).toBeDefined());
    expect(result.current.pagination).toMatchObject({ page: 0 });
    expect(result.current.paged).toBeUndefined();
    expect(result.current.documents.map(({ id }) => id)).toEqual([
      first.id,
      second.id,
    ]);
    expect(requests().length).toBeGreaterThan(0);
    const pageReads = requests().filter(
      (params) => params.get("pageMode") !== ListPageMode.Keyset
    );
    expect(pageReads.length).toBeGreaterThan(0);
    for (const params of pageReads) {
      expect(params.get("limit")).toBe(String(PAGE_SIZE));
      expect(params.get("includeTotal")).toBe("true");
      expect(Number(params.get("offset") ?? 0)).toBe(0);
    }
    for (const params of requests()) {
      expect(
        params.get("pageMode") !== ListPageMode.Keyset ||
          params.get("limit") === "1"
      ).toBe(true);
    }
    const nextPageReads = () =>
      requests().filter((params) => params.get("offset") === String(PAGE_SIZE));
    act(() => {
      result.current.pagination?.preparePage?.(1);
    });
    await waitFor(() => expect(nextPageReads()).toHaveLength(1));
    expect(result.current.pagination?.page).toBe(0);
    act(() => result.current.pagination?.onPageChange(1));
    await waitFor(() => expect(result.current.pagination?.page).toBe(1));
    expect(nextPageReads()).toHaveLength(1);
    rerender({ keyset: viewState({ sortBy: "comments" }), filterOpen: false });
    rerender({ keyset: viewState(), filterOpen: false });
    await waitFor(() => expect(result.current.pagination?.page).toBe(0));
  });

  it.each([
    [
      "a sort",
      viewState({ sortBy: "name" }),
      (p: URLSearchParams) =>
        expression(p).sorts?.[0]?.field === DocumentListField.Title,
    ],
    [
      "a status filter",
      viewState({ filters: { ...initialArtifactFilters, statuses: ["todo"] } }),
      (p: URLSearchParams) =>
        filterFields(p).includes(DocumentListField.StatusKey),
    ],
    [
      "an owner filter",
      viewState({ filters: { ...initialArtifactFilters, owners: ["user-2"] } }),
      (p: URLSearchParams) => filterFields(p).includes(DocumentListField.Owner),
    ],
    [
      "a tag filter",
      viewState({ filters: { ...initialArtifactFilters, tags: ["tag-1"] } }),
      (p: URLSearchParams) => filterFields(p).includes(DocumentListField.Tags),
    ],
    [
      "Favorites",
      viewState({
        filters: { ...initialArtifactFilters, favoritesOnly: true },
      }),
      (p: URLSearchParams) =>
        filterFields(p).includes(DocumentListField.Favorites),
    ],
    [
      "Mine",
      viewState({ filters: { ...initialArtifactFilters, mineOnly: true } }),
      (p: URLSearchParams) => p.get("assigneeId") === "user-1",
    ],
    [
      "Hide completed",
      viewState({
        filters: { ...initialArtifactFilters, hideCompleted: true },
      }),
      (p: URLSearchParams) => p.get("hideCompletedItems") === "true",
    ],
    [
      "an updated window",
      viewState({
        filters: {
          ...initialArtifactFilters,
          updatedPreset: TableDatePreset.Last7d,
        },
      }),
      (p: URLSearchParams) =>
        filterFields(p).includes(DocumentListField.Updated),
    ],
    [
      "an extension filter",
      viewState({
        extensionFilters: { priority: { selectedValues: ["HIGH"] } },
      }),
      (p: URLSearchParams) =>
        filterFields(p).includes(DocumentListField.Priority),
    ],
    [
      "a grouping",
      viewState({ groupBy: "status" }),
      (p: URLSearchParams) => p.get("groupBy") === DocumentListField.StatusRoot,
    ],
    [
      "a secondary grouping",
      viewState({ groupBy: "status", secondaryGroupBy: "owner" }),
      (p: URLSearchParams) =>
        p.get("secondaryGroupBy") === DocumentListField.Owner,
    ],
    [
      "the board",
      viewState({ layout: "board" }),
      (p: URLSearchParams) =>
        p.get("pageMode") === ListPageMode.Keyset && p.get("limit") !== "1",
    ],
    [
      "a kind filter",
      viewState({
        filters: { ...initialArtifactFilters, kinds: [ArtifactKind.Issue] },
      }),
      (p: URLSearchParams) =>
        p.get("pageMode") === ListPageMode.Keyset && p.get("limit") !== "1",
    ],
  ] as const)(
    "AC-2 AC-27 still reads %s from the keyset reader, under the footer its layout has",
    async (_name, state, carries) => {
      const { result } = renderRead(state);
      const isFlatList = state.layout === "list" && state.groupBy === "none";
      if (isFlatList) {
        await waitFor(() => expect(result.current.pagination).toBeDefined());
        expect(result.current.paged).toBeUndefined();
      } else {
        await waitFor(() => expect(result.current.paged).toBeDefined());
        expect(result.current.pagination).toBeUndefined();
      }
      await waitFor(() => expect(mocks.get).toHaveBeenCalled());
      expect(unboundedRequests()).toEqual([]);
      expect(requests().some(carries)).toBe(true);
    }
  );

  it("A2 keeps the offset page when a field filter was emptied, not removed", async () => {
    const { result } = renderRead(
      viewState({ extensionFilters: { project: { selectedValues: [] } } })
    );
    await waitFor(() => expect(result.current.pagination).toBeDefined());
    expect(result.current.paged).toBeUndefined();
  });

  it("R2 reads no facets until a filter surface opens, then one bounded facet read", async () => {
    const { result, rerender } = renderRead(viewState());
    await waitFor(() => expect(result.current.pagination).toBeDefined());
    const keysetReads = () =>
      requests().filter(
        (params) => params.get("pageMode") === ListPageMode.Keyset
      );
    expect(keysetReads()).toHaveLength(0);
    rerender({ keyset: viewState(), filterOpen: true });
    await waitFor(() => expect(result.current.facets).toEqual(FACETS));
    expect(keysetReads()).toHaveLength(1);
    expect(keysetReads()[0]?.get("limit")).toBe("1");
  });

  it("E1 marks the facets pending until they arrive, keeping the page", async () => {
    mocks.builtInFacets = "hold";
    const { result } = renderRead(viewState(), true);
    await waitFor(() => expect(result.current.pagination).toBeDefined());
    expect(result.current.facetsPending).toBe(true);
    expect(result.current.facets).toBeUndefined();
    expect(result.current.isError).toBe(false);
    expect(result.current.documents).toHaveLength(2);
  });

  it.each([
    ["the custom-field batch answered first", "hold", "answer"],
    ["the built-in facet page answered first", "answer", "hold"],
  ] as const)(
    "G2 keeps the facets pending while one family has not answered (%s)",
    async (_name, builtIn, custom) => {
      mocks.builtInFacets = builtIn;
      mocks.customFacets = custom;
      const { result } = renderRead(
        viewState({ facetFields: [CUSTOM_FACET_FIELD] }),
        true
      );
      await waitFor(() => expect(result.current.facets).toBeDefined());
      expect(result.current.facetsPending).toBe(true);
    }
  );

  it("G2 settles the facets once every family has answered", async () => {
    const { result } = renderRead(
      viewState({ facetFields: [CUSTOM_FACET_FIELD] }),
      true
    );
    await waitFor(() => expect(result.current.facetsPending).toBe(false));
    expect(result.current.facets).toEqual({ ...FACETS, ...CUSTOM_FACETS });
  });

  it("R1 keeps a failed facet read pending, never an error, and tries again when a filter reopens", async () => {
    mocks.builtInFacets = "fail";
    const { result, rerender } = renderRead(viewState(), true);
    const facetReads = () =>
      requests().filter((params) => params.get("limit") === "1").length;
    await waitFor(() => expect(facetReads()).toBeGreaterThan(0));
    await waitFor(() => expect(result.current.facetsPending).toBe(true));
    expect(result.current.isError).toBe(false);
    expect(result.current.documents).toHaveLength(2);
    const before = facetReads();
    mocks.builtInFacets = "answer";
    rerender({ keyset: viewState(), filterOpen: false });
    rerender({ keyset: viewState(), filterOpen: true });
    await waitFor(() => expect(facetReads()).toBeGreaterThan(before));
    await waitFor(() => expect(result.current.facets).toEqual(FACETS));
    expect(result.current.facetsPending).toBe(false);
  });

  it("R1 keeps the last good facets when a later facet read fails", async () => {
    const queryClient = createTestQueryClient();
    const { result, rerender } = renderRead(viewState(), true, queryClient);
    await waitFor(() => expect(result.current.facets).toEqual(FACETS));
    mocks.builtInFacets = "fail";
    rerender({ keyset: viewState(), filterOpen: false });
    rerender({ keyset: viewState(), filterOpen: true });
    await waitFor(() => expect(failedReads(queryClient)).toBe(1));
    expect(result.current.facets).toEqual(FACETS);
    expect(result.current.facetsPending).toBe(false);
    expect(result.current.isError).toBe(false);
  });

  it("R2 Retry reads the page again and no facets while every filter is closed", async () => {
    const { result } = renderRead(viewState());
    await waitFor(() => expect(result.current.pagination).toBeDefined());
    const pageReads = () =>
      requests().filter((params) => params.get("includeTotal") === "true")
        .length;
    const before = pageReads();
    act(() => {
      result.current.refetch();
    });
    await waitFor(() => expect(pageReads()).toBeGreaterThan(before));
    expect(
      requests().filter((params) => params.get("limit") === "1")
    ).toHaveLength(0);
  });

  it("A1 serves the filter menu's server facets from a one-row keyset read, never the page's rows", async () => {
    const { result } = renderRead(viewState(), true);
    await waitFor(() => expect(result.current.facets).toEqual(FACETS));
    const keysetReads = requests().filter(
      (params) => params.get("pageMode") === ListPageMode.Keyset
    );
    expect(keysetReads.length).toBeGreaterThan(0);
    for (const params of keysetReads) {
      expect(params.get("limit")).toBe("1");
    }
  });

  it("A4 holds only the default view's read for the flag; another view reads at once", async () => {
    mocks.flagReady = false;
    const held = renderRead(viewState());
    expect(held.result.current.isLoading).toBe(true);
    expect(mocks.get).not.toHaveBeenCalled();
    held.unmount();
    const grouped = renderRead(viewState({ groupBy: "status" }));
    await waitFor(() => expect(grouped.result.current.paged).toBeDefined());
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(unboundedRequests()).toEqual([]);
  });

  it("AC-27 a flat sorted view reads at once but shows neither footer nor scroller until the flag answers", async () => {
    mocks.flagReady = false;
    const { result } = renderRead(viewState({ sortBy: "name" }));
    await waitFor(() =>
      expect(result.current.documents.length).toBeGreaterThan(0)
    );
    expect(unboundedRequests()).toEqual([]);
    expect(result.current.isLoading).toBe(true);
    expect(result.current.pagination).toBeUndefined();
    expect(result.current.paged).toBeUndefined();
  });

  it("AC-4 reads only the exact flag key", async () => {
    mocks.enabledFlags = new Set([`${CONTINUOUS_SCROLL_LISTS_FLAG_KEY}-v2`]);
    const { result } = renderRead(viewState());
    await waitFor(() => expect(result.current.pagination).toBeDefined());
    expect(result.current.paged).toBeUndefined();
  });
});

describe("ISS-13707 off arm: flat sorted and filtered views keep their page numbers", () => {
  const SMALL_PAGE = 2;

  beforeEach(() => {
    mocks.enabledFlags = new Set();
    mocks.useTablePageSizeOptions.mockImplementation((requested: number) => ({
      isExtendedLadderEnabled: false,
      isReady: true,
      options: [SMALL_PAGE, SMALL_PAGE * 2],
      pageSize: requested === SMALL_PAGE * 2 ? SMALL_PAGE * 2 : SMALL_PAGE,
    }));
  });

  async function defaultReadoutNoun(): Promise<string> {
    const view = renderRead(viewState());
    await waitFor(() =>
      expect(view.result.current.pagination?.readout).toEqual(
        expect.any(String)
      )
    );
    const noun = view.result.current.pagination?.readout?.split(" ").at(-1);
    view.unmount();
    mocks.get.mockClear();
    return noun ?? "";
  }

  function listReads(): URLSearchParams[] {
    return requests().filter((params) => params.get("limit") !== "1");
  }

  function shownIds(result: {
    current: { documents: readonly { id: string }[] };
  }): string[] {
    return result.current.documents.map(({ id }) => id);
  }

  it.each([
    ["sorted", viewState({ sortBy: "name" })],
    [
      "filtered",
      viewState({ filters: { ...initialArtifactFilters, statuses: ["todo"] } }),
    ],
    [
      "Mine",
      viewState({ filters: { ...initialArtifactFilters, mineOnly: true } }),
    ],
    [
      "sorted and filtered",
      viewState({
        sortBy: "name",
        filters: { ...initialArtifactFilters, statuses: ["todo"] },
      }),
    ],
  ] as const)(
    "AC-25 AC-27 a %s flat view shows one keyset page under the pager, with the unsorted readout's noun and the server total",
    async (_name, state) => {
      const noun = await defaultReadoutNoun();
      expect(noun.length).toBeGreaterThan(0);
      const { result } = renderRead(state);
      await waitFor(() =>
        expect(result.current.pagination?.readout).toEqual(expect.any(String))
      );
      expect(result.current.pagination).toMatchObject({
        disabled: false,
        page: 0,
        pageSize: SMALL_PAGE,
        pageSizeOptions: [SMALL_PAGE, SMALL_PAGE * 2],
        readout: `1–2 of 3 ${noun}`,
        totalPages: 2,
      });
      expect(shownIds(result)).toEqual([first.id, second.id]);
      expect(result.current.paged).toBeUndefined();
      expect(listReads()).toHaveLength(1);
      expect(listReads()[0]?.get("pageMode")).toBe(ListPageMode.Keyset);
      expect(listReads()[0]?.has("cursor")).toBe(false);
      expect(listReads()[0]?.has("offset")).toBe(false);
    }
  );

  it("AC-28 Next reads the next page by cursor and replaces the rows; Previous reads nothing", async () => {
    const noun = await defaultReadoutNoun();
    const { result } = renderRead(viewState({ sortBy: "name" }));
    await waitFor(() =>
      expect(result.current.pagination?.readout).toEqual(expect.any(String))
    );
    act(() => result.current.pagination?.onPageChange(1));
    await waitFor(() => expect(shownIds(result)).toEqual([third.id]));
    expect(result.current.pagination).toMatchObject({
      page: 1,
      readout: `3–3 of 3 ${noun}`,
    });
    const cursorReads = listReads().filter(
      (params) => params.get("cursor") === NEXT_CURSOR
    );
    expect(cursorReads).toHaveLength(1);
    expect(cursorReads[0]?.get("pageMode")).toBe(ListPageMode.Keyset);

    const readsBefore = requests().length;
    act(() => result.current.pagination?.onPageChange(0));
    expect(shownIds(result)).toEqual([first.id, second.id]);
    expect(result.current.pagination?.readout).toBe(`1–2 of 3 ${noun}`);
    expect(requests()).toHaveLength(readsBefore);
  });

  it("AC-29 a new rows-per-page choice reads at that size from the first page", async () => {
    const { result } = renderRead(viewState({ sortBy: "name" }));
    await waitFor(() =>
      expect(result.current.pagination?.readout).toEqual(expect.any(String))
    );
    act(() => result.current.pagination?.onPageChange(1));
    await waitFor(() => expect(result.current.pagination?.page).toBe(1));
    act(() => result.current.pagination?.onPageSizeChange?.(SMALL_PAGE * 2));
    await waitFor(() =>
      expect(result.current.pagination).toMatchObject({
        page: 0,
        pageSize: SMALL_PAGE * 2,
      })
    );
    await waitFor(() =>
      expect(
        listReads().some(
          (params) =>
            params.get("limit") === String(SMALL_PAGE * 2) &&
            !params.has("cursor")
        )
      ).toBe(true)
    );
    await waitFor(() =>
      expect(shownIds(result)).toEqual([first.id, second.id, third.id])
    );
  });

  it("AC-27 the total is read again with the list, never counted from loaded rows", async () => {
    const { result } = renderRead(viewState({ sortBy: "name" }));
    await waitFor(() => expect(result.current.pagination?.totalPages).toBe(2));
    mocks.firstPageTotal = 9;
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.pagination?.totalPages).toBe(5));
    expect(result.current.pagination?.readout).toContain(" of 9 ");
  });

  it("AC-30 a first page with no total shows its rows and no footer", async () => {
    mocks.firstPageTotal = undefined;
    const { result } = renderRead(viewState({ sortBy: "name" }));
    await waitFor(() =>
      expect(shownIds(result)).toEqual([first.id, second.id])
    );
    expect(result.current.pagination).toBeUndefined();
    expect(result.current.paged).toBeUndefined();
  });

  it("AC-31 with the flag on, the sorted view keeps the continuous reader and a footer without numbered pages", async () => {
    mocks.enabledFlags = new Set([CONTINUOUS_SCROLL_LISTS_FLAG_KEY]);
    const { result } = renderRead(viewState({ sortBy: "name" }));
    await waitFor(() => expect(result.current.paged).toBeDefined());
    await waitFor(() =>
      expect(shownIds(result)).toEqual([first.id, second.id])
    );
    expect(result.current.pagination).toBeUndefined();
    expect(result.current.scrollPagination?.(2, 3)).toMatchObject({
      readout: "1–2 of 3 issues",
      totalPages: 0,
      pageSize: SMALL_PAGE,
    });
  });

  it.each([
    ["a grouping", viewState({ sortBy: "name", groupBy: "status" })],
    ["the board", viewState({ sortBy: "name", layout: "board" })],
  ] as const)(
    "AC-31 %s keeps no footer with the flag off",
    async (_name, state) => {
      const { result } = renderRead(state);
      await waitFor(() => expect(result.current.paged).toBeDefined());
      await waitFor(() => expect(mocks.get).toHaveBeenCalled());
      expect(result.current.pagination).toBeUndefined();
    }
  );
});

function failedReads(queryClient: QueryClient): number {
  return queryClient
    .getQueryCache()
    .findAll()
    .filter((query) => query.state.status === "error").length;
}
