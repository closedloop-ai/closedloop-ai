// @vitest-environment jsdom

import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { DocumentType } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import { ListSortDirection } from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { documentCustomFieldColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import { useDocumentsUniversalKeysetRead } from "@repo/app/documents/hooks/use-documents-universal-keyset-read";
import type { DocumentsKeysetViewState } from "@repo/app/documents/lib/documents-keyset-query";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { TableDatePreset } from "@repo/design-system/components/ui/filter-popover";
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pages: vi.fn(),
  facets: vi.fn(),
  groups: vi.fn(),
  fetchNextPage: vi.fn(),
  refetchPages: vi.fn(),
  refetchGroups: vi.fn(),
}));

vi.mock("@repo/app/documents/hooks/use-documents-keyset", () => ({
  useDocumentsKeysetPages: mocks.pages,
  useDocumentsKeysetGroups: mocks.groups,
  useDocumentsKeysetFacets: mocks.facets,
}));

const PAGE_INFO = {
  capability: LIST_PAGE_CAPABILITY,
  limit: 2,
  now: "2026-10-29T18:00:00.000Z",
};

describe("Documents universal keyset read", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pages.mockReturnValue({
      data: { pages: [] },
      hasNextPage: false,
      isLoading: false,
      isFetching: false,
      isError: false,
      fetchNextPage: mocks.fetchNextPage,
      refetch: mocks.refetchPages,
    });
    mocks.groups.mockReturnValue({
      data: { groups: [], total: 0, pageInfo: PAGE_INFO },
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: mocks.refetchGroups,
    });
    mocks.facets.mockReturnValue([]);
  });
  afterEach(() => vi.useRealTimers());

  const boundedCases: ReadonlyArray<
    readonly [string, Partial<DocumentsKeysetViewState>]
  > = [
    ["filter", { filters: { ...initialArtifactFilters, owners: ["user-1"] } }],
    ["primary group", { groupBy: "status" }],
    ["secondary group", { groupBy: "status", secondaryGroupBy: "owner" }],
    ["board", { groupBy: "status", layout: "board" }],
    ["sort", { sortBy: "slug", sortDir: "desc" }],
  ];

  it("AC-002 sends the same document-only scope to board groups, facets and row reads", () => {
    renderHook(() =>
      useDocumentsUniversalKeysetRead({
        enabled: true,
        keysetState: state({
          groupBy: "status",
          layout: "board",
          facetFields: [
            `${LIST_QUERY_CUSTOM_FIELD_PREFIX}00000000-0000-4000-8000-000000000001`,
          ],
        }),
        listParams: {
          types: [
            DocumentType.Prd,
            DocumentType.ImplementationPlan,
            DocumentType.Doc,
          ],
        },
        pageSize: 17,
      })
    );
    const requests = [
      ...mocks.pages.mock.calls.map(([request]) => request),
      ...mocks.groups.mock.calls.map(([request]) => request),
      ...mocks.facets.mock.calls.map(([request]) => request),
    ];
    expect(mocks.groups).toHaveBeenCalled();
    expect(mocks.pages).toHaveBeenCalled();
    expect(mocks.facets).toHaveBeenCalled();
    for (const request of requests) {
      expect(request.scope.types).toEqual([
        DocumentType.Prd,
        DocumentType.ImplementationPlan,
        DocumentType.Doc,
      ]);
    }
  });

  it("ISS-13931 carries Hide completed into the grouped, facet and row scope", () => {
    renderHook(() =>
      useDocumentsUniversalKeysetRead({
        enabled: true,
        keysetState: state({
          groupBy: "status",
          filters: { ...initialArtifactFilters, hideCompleted: true },
        }),
        listParams: { types: [DocumentType.Feature] },
        pageSize: 17,
      })
    );
    const requests = [
      ...mocks.pages.mock.calls.map(([request]) => request),
      ...mocks.groups.mock.calls.map(([request]) => request),
    ];
    expect(mocks.groups).toHaveBeenCalled();
    for (const request of requests) {
      expect(request.scope.hideCompletedItems).toBe(true);
    }
  });

  it("ISS-13931 leaves the completion scope off when Hide completed is off", () => {
    renderHook(() =>
      useDocumentsUniversalKeysetRead({
        enabled: true,
        keysetState: state({ groupBy: "status" }),
        listParams: { types: [DocumentType.Feature] },
        pageSize: 17,
      })
    );
    expect(mocks.groups).toHaveBeenCalled();
    for (const [request] of mocks.groups.mock.calls) {
      expect(Object.hasOwn(request.scope, "hideCompletedItems")).toBe(false);
    }
  });

  it.each(boundedCases)(
    "keeps every %s request bounded",
    (_name, overrides) => {
      renderHook(() =>
        useDocumentsUniversalKeysetRead({
          enabled: true,
          keysetState: state(overrides),
          listParams: { types: [DocumentType.Prd, DocumentType.Feature] },
          pageSize: 17,
        })
      );

      const requests = [
        ...mocks.pages.mock.calls.map(([request]) => request),
        ...mocks.groups.mock.calls.map(([request]) => request),
      ];
      expect(requests.length).toBeGreaterThan(0);
      for (const request of requests) {
        expect(request.limit).toBeGreaterThan(0);
        expect(Object.hasOwn(request, "offset")).toBe(false);
      }
      expect(requests.some((request) => request.limit === 17)).toBe(true);
    }
  );

  it("appends descending pages in server order, deduping an overlap without moving ties or empties", () => {
    const firstTie = createMockDocument({
      id: "tie-z",
      slug: "same",
      title: "First server tie",
    });
    const secondTie = createMockDocument({
      id: "tie-a",
      slug: "same",
      title: "Second server tie",
    });
    const empty = createMockDocument({
      id: "empty",
      slug: "",
      title: "Empty slug",
    });
    mocks.pages.mockReturnValue({
      data: {
        pages: [
          {
            items: [firstTie, secondTie],
            total: 3,
            hasMore: true,
            nextCursor: "next",
            pageInfo: PAGE_INFO,
          },
          { items: [secondTie, empty], hasMore: false, pageInfo: PAGE_INFO },
        ],
      },
      hasNextPage: false,
      isLoading: false,
      isFetching: false,
      isError: false,
      fetchNextPage: mocks.fetchNextPage,
      refetch: mocks.refetchPages,
    });

    const { result } = renderHook(() =>
      useDocumentsUniversalKeysetRead({
        enabled: true,
        keysetState: state({ sortBy: "slug", sortDir: "desc" }),
        listParams: { types: [DocumentType.Prd, DocumentType.Feature] },
        pageSize: 2,
      })
    );

    expect(
      result.current.read.documents.map((document) => document.id)
    ).toEqual(["tie-z", "tie-a", "empty"]);
    const [request] = mocks.pages.mock.calls[0] ?? [];
    expect(request).toMatchObject({
      limit: 2,
      expression: {
        sorts: [
          {
            field: DocumentListField.Slug,
            direction: ListSortDirection.Desc,
          },
        ],
      },
    });
  });

  it("keeps row reads independent of more than 25 custom facets", () => {
    const fields = Array.from(
      { length: 26 },
      (_, index) => `customField:${String(index).padStart(36, "0")}`
    );
    renderHook(() =>
      useDocumentsUniversalKeysetRead({
        enabled: true,
        keysetState: state({ facetFields: fields }),
        listParams: { types: [DocumentType.Doc] },
        pageSize: 2,
      })
    );
    const rowRequests = mocks.pages.mock.calls.map(([request]) => request);
    expect(
      rowRequests.every((request) => (request.facetFields?.length ?? 0) === 0)
    ).toBe(true);
    expect(mocks.facets).toHaveBeenCalledWith(
      expect.objectContaining({ facetFields: fields }),
      true
    );
  });

  it("keeps rows and successful facets when another facet batch fails", () => {
    const facet = {
      availability: BranchListFacetAvailability.Complete,
      options: [{ value: "a", count: 1 }],
    };
    mocks.pages.mockReturnValue({
      data: {
        pages: [
          {
            items: [],
            total: 1,
            hasMore: false,
            facets: { owner: facet },
            pageInfo: PAGE_INFO,
          },
        ],
      },
      hasNextPage: false,
      isLoading: false,
      isFetching: false,
      isError: false,
      fetchNextPage: mocks.fetchNextPage,
      refetch: mocks.refetchPages,
    });
    mocks.facets.mockReturnValue([
      { data: { facets: { "customField:a": facet } } },
      { isError: true },
    ]);
    const { result } = renderHook(() =>
      useDocumentsUniversalKeysetRead({
        enabled: true,
        keysetState: state({ facetFields: ["customField:a", "customField:b"] }),
        listParams: { types: [DocumentType.Doc] },
        pageSize: 2,
      })
    );
    expect(result.current.read.isError).toBe(false);
    expect(result.current.total).toBe(1);
    expect(result.current.facets).toEqual({
      owner: facet,
      "customField:a": facet,
    });
  });

  it("holds a saved label's rows while its ID facet resolves, then applies the ID", () => {
    const fieldId = "00000000-0000-4000-8000-000000000001";
    const optionId = "00000000-0000-4000-8000-000000000002";
    const columnId = documentCustomFieldColumnId(fieldId);
    let selected = state({
      customFieldTypes: { [columnId]: CustomFieldType.Reference },
      extensionFilters: { [columnId]: { selectedValues: ["Plan A"] } },
      facetFields: [`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${fieldId}`],
    });
    mocks.facets.mockReturnValue([{ isPending: true }]);
    const { result, rerender } = renderHook(() =>
      useDocumentsUniversalKeysetRead({
        enabled: true,
        keysetState: selected,
        listParams: { types: [DocumentType.Doc] },
        pageSize: 2,
      })
    );
    expect(mocks.pages).toHaveBeenCalledWith(expect.any(Object), false);
    expect(mocks.facets).toHaveBeenCalledWith(expect.any(Object), true);
    expect(result.current.read.isLoading).toBe(true);
    mocks.pages.mockClear();
    mocks.facets.mockReturnValue([]);
    selected = {
      ...selected,
      referenceOptions: [{ id: optionId, name: "Plan A" }],
    };
    rerender();
    expect(mocks.pages).toHaveBeenCalledWith(
      expect.objectContaining({
        expression: expect.objectContaining({
          filters: [expect.objectContaining({ values: [optionId] })],
        }),
      }),
      true
    );
  });

  it("holds a saved People label while the roster loads, then reads with its ID", () => {
    const fieldId = "00000000-0000-4000-8000-000000000010";
    const optionId = "00000000-0000-4000-8000-000000000011";
    const columnId = documentCustomFieldColumnId(fieldId);
    let selected = state({
      customFieldTypes: { [columnId]: CustomFieldType.People },
      extensionFilters: { [columnId]: { selectedValues: ["Sam Chen"] } },
      peopleOptions: [],
      resolutionPending: true,
    });
    const { result, rerender } = renderHook(() =>
      useDocumentsUniversalKeysetRead({
        enabled: true,
        keysetState: selected,
        listParams: { types: [DocumentType.Doc] },
        pageSize: 2,
      })
    );
    expect(result.current.read.isLoading).toBe(true);
    expect(result.current.read.isError).toBe(false);
    expect(mocks.pages).toHaveBeenCalledWith(expect.any(Object), false);
    mocks.pages.mockClear();
    selected = {
      ...selected,
      peopleOptions: [{ id: optionId, name: "Sam Chen" }],
      resolutionPending: false,
    };
    rerender();
    expect(mocks.pages).toHaveBeenCalledWith(
      expect.objectContaining({
        expression: expect.objectContaining({
          filters: [expect.objectContaining({ values: [optionId] })],
        }),
      }),
      true
    );
  });

  it("keeps the settled recency predicate and cell request identity when only presentation controls change", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-29T18:00:00.000Z"));
    const selected = state({
      filters: {
        ...initialArtifactFilters,
        updatedPreset: TableDatePreset.Last7d,
      },
      groupBy: "status",
    });
    const { result, rerender } = renderHook(
      ({ view }) =>
        useDocumentsUniversalKeysetRead({
          enabled: true,
          keysetState: view,
          listParams: { types: [DocumentType.Doc] },
          pageSize: 2,
        }),
      { initialProps: { view: selected } }
    );
    const firstRequest = JSON.stringify(result.current.request);
    vi.setSystemTime(new Date("2026-10-29T20:00:00.000Z"));
    rerender({
      view: {
        ...selected,
        collapsedGroups: { status: ["done"] },
        layout: "board",
        showEmptyGroups: true,
      },
    });

    expect(JSON.stringify(result.current.request)).toBe(firstRequest);
  });
});

function state(
  overrides: Partial<DocumentsKeysetViewState> = {}
): DocumentsKeysetViewState {
  return {
    filters: initialArtifactFilters,
    extensionFilters: {},
    groupBy: "none",
    secondaryGroupBy: "none",
    sortBy: null,
    sortDir: "asc",
    currentUserId: "user-1",
    facetFields: [],
    collapsedGroups: {},
    showEmptyGroups: false,
    showEmptySubgroups: false,
    groupOrder: "asc",
    secondaryGroupOrder: "asc",
    layout: "list",
    ...overrides,
  };
}
