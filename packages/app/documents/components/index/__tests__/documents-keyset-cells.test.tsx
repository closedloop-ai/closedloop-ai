// @vitest-environment jsdom

import type { DocumentWithProject } from "@repo/api/src/types/document";
import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  type ListGroupHeader,
} from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_VERSION } from "@repo/api/src/types/list-query-expression";
import { DocumentsKeysetCells } from "@repo/app/documents/components/index/documents-keyset-cells";
import type { DocumentsKeysetRequest } from "@repo/app/documents/lib/documents-keyset-read";
import {
  activePagedListCells,
  pagedListCellId,
} from "@repo/app/shared/hooks/use-paged-list-cells";
import type { PagedListCellState } from "@repo/app/shared/lib/paged-list-source";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const queries = vi.hoisted(() => ({
  useDocumentsKeysetPages: vi.fn(),
  ownerOneNext: vi.fn(),
  ownerTwoNext: vi.fn(),
}));

vi.mock("@repo/app/documents/hooks/use-documents-keyset", () => ({
  useDocumentsKeysetPages: queries.useDocumentsKeysetPages,
}));

const GROUPS: ListGroupHeader[] = [
  {
    key: "done",
    count: 7,
    subgroups: [
      { key: "owner-1", count: 3 },
      { key: "owner-2", count: 4 },
    ],
  },
];
const REQUEST: DocumentsKeysetRequest = {
  expression: { version: LIST_QUERY_EXPRESSION_VERSION },
  limit: 1,
  scope: {},
  groupBy: "statusRoot",
  secondaryGroupBy: "owner",
};

describe("Design A Documents cell reads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queries.ownerOneNext.mockResolvedValue({ isError: false });
    queries.ownerTwoNext.mockResolvedValue({ isError: false });
    queries.useDocumentsKeysetPages.mockImplementation(
      (request: DocumentsKeysetRequest) => ({
        data: undefined,
        hasNextPage: true,
        isError: false,
        isFetching: false,
        isFetchingNextPage: false,
        isRefetching: false,
        isPending: false,
        isLoading: false,
        fetchNextPage:
          request.secondaryGroupKey === "owner-1"
            ? queries.ownerOneNext
            : queries.ownerTwoNext,
        refetch: vi.fn(),
      })
    );
  });

  it("gives each expanded secondary cell its own keys and continuation", async () => {
    const states = new Map<string, PagedListCellState<DocumentWithProject>>();
    render(
      <DocumentsKeysetCells
        cells={activePagedListCells({
          collapsedGroups: {},
          groupBy: "status",
          groupOrder: "custom",
          groups: GROUPS,
          secondaryGroupBy: "owner",
          secondaryGroupOrder: "asc",
        })}
        enabledCellIds={
          new Set([
            pagedListCellId("done", "owner-1"),
            pagedListCellId("done", "owner-2"),
          ])
        }
        onCellChange={(id, state) => states.set(id, state)}
        request={REQUEST}
      />
    );

    await waitFor(() => expect(states.size).toBe(2));
    expect(queries.useDocumentsKeysetPages).toHaveBeenCalledWith(
      expect.objectContaining({
        groupKey: "done",
        secondaryGroupKey: "owner-1",
        includeAggregates: false,
      }),
      true
    );
    expect(queries.useDocumentsKeysetPages).toHaveBeenCalledWith(
      expect.objectContaining({
        groupKey: "done",
        secondaryGroupKey: "owner-2",
        includeAggregates: false,
      }),
      true
    );

    states.get(pagedListCellId("done", "owner-1"))?.fetchNextPage();
    expect(queries.ownerOneNext).toHaveBeenCalledWith({
      cancelRefetch: false,
    });
    expect(queries.ownerTwoNext).not.toHaveBeenCalled();

    states.get(pagedListCellId("done", "owner-2"))?.fetchNextPage();
    expect(queries.ownerTwoNext).toHaveBeenCalledWith({
      cancelRefetch: false,
    });
  });

  it("sends the wire empty token for null primary and secondary keys", () => {
    render(
      <DocumentsKeysetCells
        cells={activePagedListCells({
          collapsedGroups: {},
          groupBy: "status",
          groupOrder: "custom",
          groups: [
            { key: null, count: 2, subgroups: [{ key: null, count: 2 }] },
          ],
          secondaryGroupBy: "owner",
          secondaryGroupOrder: "asc",
        })}
        enabledCellIds={new Set([pagedListCellId(null, null)])}
        onCellChange={vi.fn()}
        request={REQUEST}
      />
    );

    expect(queries.useDocumentsKeysetPages).toHaveBeenCalledWith(
      expect.objectContaining({
        groupKey: LIST_PAGE_EMPTY_GROUP_KEY,
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      }),
      true
    );
  });

  it("session AC-005 (ISS-13697 Daveth ruling) gives a refetching group its own prioritized continuation", async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    let liveFetch = {
      isFetchingNextPage: false,
      isRefetching: true,
      loadedPageCount: 1,
    };
    queries.ownerOneNext.mockImplementation(() => {
      liveFetch = {
        isFetchingNextPage: false,
        isRefetching: false,
        loadedPageCount: 2,
      };
      return Promise.resolve({ isError: false });
    });
    queries.useDocumentsKeysetPages.mockImplementation(
      (request: DocumentsKeysetRequest) => ({
        currentFetch: () => liveFetch,
        data: { pages: [{ items: [createMockDocument({ id: "first" })] }] },
        hasNextPage: true,
        isError: false,
        isFetching: request.secondaryGroupKey === "owner-1",
        isFetchingNextPage: false,
        isRefetching: request.secondaryGroupKey === "owner-1",
        isPending: false,
        isLoading: false,
        fetchNextPage:
          request.secondaryGroupKey === "owner-1"
            ? queries.ownerOneNext
            : queries.ownerTwoNext,
        refetch,
      })
    );
    const states = new Map<string, PagedListCellState<DocumentWithProject>>();
    render(
      <DocumentsKeysetCells
        cells={activePagedListCells({
          collapsedGroups: {},
          groupBy: "status",
          groupOrder: "custom",
          groups: GROUPS,
          secondaryGroupBy: "owner",
          secondaryGroupOrder: "asc",
        })}
        enabledCellIds={new Set([pagedListCellId("done", "owner-1")])}
        onCellChange={(id, state) => states.set(id, state)}
        request={REQUEST}
      />
    );
    await waitFor(() => expect(states.size).toBe(1));

    states.get(pagedListCellId("done", "owner-1"))?.fetchNextPage();
    expect(queries.ownerOneNext).toHaveBeenCalledExactlyOnceWith({
      cancelRefetch: true,
    });
    expect(queries.ownerTwoNext).not.toHaveBeenCalled();
    await waitFor(() => expect(refetch).toHaveBeenCalledOnce());
  });

  it("keeps one row per ID when a secondary cell's pages overlap", async () => {
    const first = createMockDocument({ id: "first" });
    const second = createMockDocument({ id: "second" });
    queries.useDocumentsKeysetPages.mockReturnValue({
      data: {
        pages: [{ items: [first, second] }, { items: [second] }],
      },
      hasNextPage: false,
      isError: false,
      isFetching: false,
      isFetchingNextPage: false,
      isRefetching: false,
      isPending: false,
      isLoading: false,
      fetchNextPage: vi.fn(),
      refetch: vi.fn(),
    });
    const onCellChange = vi.fn();
    render(
      <DocumentsKeysetCells
        cells={activePagedListCells({
          collapsedGroups: {},
          groupBy: "status",
          groupOrder: "custom",
          groups: GROUPS,
          secondaryGroupBy: "owner",
          secondaryGroupOrder: "asc",
        })}
        enabledCellIds={new Set([pagedListCellId("done", "owner-1")])}
        onCellChange={onCellChange}
        request={REQUEST}
      />
    );

    await waitFor(() => expect(onCellChange).toHaveBeenCalled());
    expect(
      onCellChange.mock.lastCall?.[1].items.map(
        (item: { id: string }) => item.id
      )
    ).toEqual(["first", "second"]);
  });
});
