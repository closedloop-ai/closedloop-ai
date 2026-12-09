// @vitest-environment jsdom

import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  LIST_QUERY_MAX_CLAUSES,
} from "@repo/api/src/types/list-query-expression";
import {
  batchDocumentFacetFields,
  useDocumentsKeysetFacets,
  useDocumentsKeysetPages,
} from "@repo/app/documents/hooks/use-documents-keyset";
import { QueryClient } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  useQueries: vi.fn(
    (_options: {
      queries: {
        queryKey: unknown[];
        enabled: boolean;
        queryFn: () => Promise<unknown>;
      }[];
    }) => []
  ),
  useInfiniteQuery: vi.fn(
    (_options: {
      queryFn: (input: {
        pageParam: string | null;
        client: QueryClient;
        queryKey: readonly unknown[];
      }) => Promise<unknown>;
    }) => ({})
  ),
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: mocks.get }),
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQueries: mocks.useQueries,
  useInfiniteQuery: mocks.useInfiniteQuery,
  useQueryClient: () => ({ getQueryState: () => undefined }),
}));

describe("Documents custom facet batches", () => {
  beforeEach(() => vi.clearAllMocks());
  it("AC-PR-03 splits 26 offered fields into capped first-page requests", async () => {
    const fields = Array.from(
      { length: LIST_QUERY_MAX_CLAUSES + 1 },
      (_, index) => `customField:${String(index).padStart(36, "0")}`
    );
    expect(
      batchDocumentFacetFields(fields).map((batch) => batch.length)
    ).toEqual([LIST_QUERY_MAX_CLAUSES, 1]);
    renderHook(() =>
      useDocumentsKeysetFacets(
        {
          scope: {},
          expression: { version: LIST_QUERY_EXPRESSION_VERSION },
          limit: 20,
          facetFields: fields,
        },
        true
      )
    );
    const options = mocks.useQueries.mock.calls.at(-1)?.[0];
    expect(options?.queries).toHaveLength(2);
    expect(
      options?.queries.map((query) => query.queryKey.at(-1))
    ).toMatchObject([
      { facetFields: fields.slice(0, LIST_QUERY_MAX_CLAUSES) },
      { facetFields: fields.slice(LIST_QUERY_MAX_CLAUSES) },
    ]);
    expect(options?.queries.every((query) => query.enabled)).toBe(true);
    mocks.get.mockResolvedValue({
      items: [],
      total: 0,
      hasMore: false,
      pageInfo: {
        capability: LIST_PAGE_CAPABILITY,
        limit: 1,
        now: "2026-10-29T18:00:00.000Z",
      },
    });
    await Promise.all(options?.queries.map((query) => query.queryFn()) ?? []);
    expect(
      mocks.get.mock.calls.map(
        ([url]) =>
          new URLSearchParams(String(url).split("?")[1]).getAll("facetFields")
            .length
      )
    ).toEqual([LIST_QUERY_MAX_CLAUSES, 1]);
  });

  it("sends facets on the first page and omits them for a cursor page", async () => {
    mocks.get.mockResolvedValue({
      items: [],
      total: 0,
      hasMore: false,
      pageInfo: {
        capability: LIST_PAGE_CAPABILITY,
        limit: 20,
        now: "2026-10-29T18:00:00.000Z",
      },
    });
    renderHook(() =>
      useDocumentsKeysetPages(
        {
          scope: {},
          expression: { version: LIST_QUERY_EXPRESSION_VERSION },
          limit: 20,
          facetFields: ["customField:00000000-0000-4000-8000-000000000001"],
        },
        true
      )
    );
    const queryFn = mocks.useInfiniteQuery.mock.calls.at(-1)?.[0].queryFn;
    expect(queryFn).toBeDefined();
    const context = { client: new QueryClient(), queryKey: [] };
    await queryFn?.({ ...context, pageParam: null });
    await queryFn?.({ ...context, pageParam: "cursor" });
    const [first, next] = mocks.get.mock.calls.map(
      ([url]) => new URLSearchParams(String(url).split("?")[1])
    );
    expect(first.getAll("facetFields")).toHaveLength(1);
    expect(next.getAll("facetFields")).toHaveLength(0);
  });
});
