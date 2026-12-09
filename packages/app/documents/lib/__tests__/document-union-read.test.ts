import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { DocumentType } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import { DOCUMENT_SUMMARY_MAX_QUERY_LENGTH } from "@repo/api/src/types/document-metric-scope";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { ApiError } from "@repo/app/shared/api/api-error";
import type { ApiClient } from "@repo/app/shared/api/create-api-client";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { describe, expect, it, vi } from "vitest";
import {
  readDocumentPageWithSubtypeUnion,
  readDocumentSummaryWithSubtypeUnion,
  readDocumentsWithSubtypeUnion,
} from "../document-union-read";

describe("union subtype reads across API versions", () => {
  it("uses the server page and total when the subtype union was applied", async () => {
    const page = {
      items: [],
      total: 120,
      limit: 25,
      offset: 25,
      hasMore: true,
      appliedTypes: types,
    };
    const get = vi.fn().mockResolvedValue(page);
    expect(
      await readDocumentPageWithSubtypeUnion({ get } as unknown as ApiClient, {
        types,
        limit: 25,
        offset: 25,
      })
    ).toEqual(page);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("reconstructs a correctly ordered combined page when an old server ignores types", async () => {
    const get = vi.fn((url: string) => {
      const params = new URL(url, "https://api.test").searchParams;
      if (params.has("types")) {
        return { items: [], total: 999, limit: 1, offset: 1, hasMore: true };
      }
      const type = params.get("type");
      return [
        createMockDocument({
          id: type!,
          type: type as typeof DocumentType.Prd,
          createdAt: new Date(
            type === DocumentType.Doc ? "2026-10-07" : "2026-10-06"
          ),
        }),
      ];
    });
    const page = await readDocumentPageWithSubtypeUnion(
      { get } as unknown as ApiClient,
      { types, limit: 1, offset: 1 }
    );
    expect(page.total).toBe(3);
    expect(page.items.map((row) => row.id)).toEqual([DocumentType.Prd]);
    expect(page.hasMore).toBe(true);
    expect(
      get.mock.calls
        .slice(1)
        .every(
          ([url]) => !new URL(url, "https://api.test").searchParams.has("limit")
        )
    ).toBe(true);
  });

  it("falls back to scalar filters only for unsupported union errors", async () => {
    const get = vi.fn((url: string) => {
      const params = new URL(url, "https://api.test").searchParams;
      if (params.has("types")) {
        throw new ApiError("Unrecognized key: types", 400);
      }
      return [
        createMockDocument({
          type: params.get("type") as typeof DocumentType.Prd,
        }),
      ];
    });
    expect(
      await readDocumentsWithSubtypeUnion({ get } as unknown as ApiClient, {
        types,
      })
    ).toHaveLength(3);
    const denied = vi.fn().mockRejectedValue(new ApiError("Forbidden", 403));
    await expect(
      readDocumentsWithSubtypeUnion({ get: denied } as unknown as ApiClient, {
        types,
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(denied).toHaveBeenCalledTimes(1);
  });

  it("never accepts an old whole-org aggregate as the combined subtype summary", async () => {
    const get = vi.fn((url: string) => {
      const params = new URL(url, "https://api.test").searchParams;
      const count = params.has("types") ? 999 : 2;
      return {
        total: count,
        producedByAgentSessions: count,
        updatedInWindow: 1,
        neverEdited: 0,
        windowDays: 7,
      };
    });
    const summary = await readDocumentSummaryWithSubtypeUnion(
      { get } as unknown as ApiClient,
      { types },
      (body) => body as DocumentListSummary
    );
    expect(summary).toMatchObject({
      total: 6,
      producedByAgentSessions: 6,
      updatedInWindow: 3,
    });
    expect(get).toHaveBeenCalledTimes(4);
  });

  it("ISS-13669 sends a long paged metric expression in a body", async () => {
    const listQuery: ListQueryExpression = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [
        {
          field: DocumentListField.Title,
          operator: ListFilterOperator.IsAnyOf,
          values: ["x".repeat(DOCUMENT_SUMMARY_MAX_QUERY_LENGTH)],
        },
      ],
    };
    const body: DocumentListSummary = {
      total: 1,
      producedByAgentSessions: 0,
      updatedInWindow: 1,
      neverEdited: 0,
      windowDays: 7,
    };
    const get = vi.fn();
    const post = vi.fn().mockResolvedValue(body);

    const summary = await readDocumentSummaryWithSubtypeUnion(
      { get, post } as unknown as ApiClient,
      { listQuery },
      (response) => response as DocumentListSummary
    );

    expect(summary).toEqual(body);
    expect(post).toHaveBeenCalledWith(
      "/documents/summary",
      expect.objectContaining({ query: expect.any(String) })
    );
    const postedQuery = new URLSearchParams(post.mock.calls[0]?.[1]?.query);
    expect(postedQuery.has("listQuery")).toBe(true);
    expect(get).not.toHaveBeenCalled();
  });

  it("keeps unbounded results restricted if an old server silently ignores types", async () => {
    const get = vi
      .fn()
      .mockResolvedValue([
        createMockDocument({ type: DocumentType.Doc }),
        createMockDocument({ type: DocumentType.Feature }),
      ]);
    const rows = await readDocumentsWithSubtypeUnion(
      { get } as unknown as ApiClient,
      { types }
    );
    expect(rows.map((row) => row.type)).toEqual([DocumentType.Doc]);
  });
});

const types = [
  DocumentType.Prd,
  DocumentType.ImplementationPlan,
  DocumentType.Doc,
];

const OLD_SERVER_SORT_REFUSAL = 'Unrecognized keys: "sortBy", "sortDir"';

describe("paged read sort across API versions", () => {
  const sort = {
    key: AssignedTreeSortKey.Title,
    direction: AssignedTreeSortDirection.Desc,
  };
  const serverPage = {
    items: [],
    total: 60,
    limit: 25,
    offset: 0,
    hasMore: true,
  };

  it("[ISS-13167] sends the sort as sortBy and sortDir with the paged read", async () => {
    const get = vi.fn().mockResolvedValue(serverPage);
    await readDocumentPageWithSubtypeUnion({ get } as unknown as ApiClient, {
      limit: 25,
      offset: 0,
      sort,
    });

    const params = new URL(get.mock.calls[0][0], "https://api.test")
      .searchParams;
    expect(params.get("sortBy")).toBe(AssignedTreeSortKey.Title);
    expect(params.get("sortDir")).toBe(AssignedTreeSortDirection.Desc);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("[ISS-13167] an older API that rejects the sort params as unrecognized keys is read again without them and shows no error", async () => {
    const get = vi.fn((url: string) => {
      const params = new URL(url, "https://api.test").searchParams;
      return params.has("sortBy")
        ? Promise.reject(new ApiError(OLD_SERVER_SORT_REFUSAL, 400))
        : Promise.resolve(serverPage);
    });

    const page = await readDocumentPageWithSubtypeUnion(
      { get } as unknown as ApiClient,
      { limit: 25, offset: 0, sort }
    );

    expect(page.total).toBe(60);
    expect(get).toHaveBeenCalledTimes(2);
    const retry = new URL(get.mock.calls[1][0], "https://api.test")
      .searchParams;
    expect(retry.has("sortBy")).toBe(false);
    expect(retry.has("sortDir")).toBe(false);
    expect(retry.get("limit")).toBe("25");
  });

  it("[ISS-13167] a 400 from a current server that refuses the sort is not retried and surfaces", async () => {
    const get = vi
      .fn()
      .mockRejectedValue(
        new ApiError("sortBy: Invalid option: expected one of title", 400)
      );

    await expect(
      readDocumentPageWithSubtypeUnion({ get } as unknown as ApiClient, {
        limit: 25,
        offset: 0,
        sort,
      })
    ).rejects.toThrow("sortBy: Invalid option");
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("[ISS-13167] a 400 that names unrecognized keys other than the sort params is not retried without the sort", async () => {
    const get = vi
      .fn()
      .mockRejectedValue(new ApiError('Unrecognized key: "nope"', 400));

    await expect(
      readDocumentPageWithSubtypeUnion({ get } as unknown as ApiClient, {
        limit: 25,
        offset: 0,
        sort,
      })
    ).rejects.toThrow("nope");
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("[ISS-13167] an older API that ignores the sort params returns its default order as the page, unchanged", async () => {
    const get = vi.fn().mockResolvedValue(serverPage);

    const page = await readDocumentPageWithSubtypeUnion(
      { get } as unknown as ApiClient,
      { limit: 25, offset: 0, sort }
    );

    expect(page).toEqual(expect.objectContaining({ total: 60, limit: 25 }));
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("[ISS-13167] a 400 on a read with no sort is not retried, and a non-400 failure with a sort is not retried", async () => {
    const badRequest = vi
      .fn()
      .mockRejectedValue(new ApiError("Invalid status", 400));
    await expect(
      readDocumentPageWithSubtypeUnion(
        { get: badRequest } as unknown as ApiClient,
        { limit: 25 }
      )
    ).rejects.toThrow("Invalid status");
    expect(badRequest).toHaveBeenCalledTimes(1);

    const serverError = vi.fn().mockRejectedValue(new ApiError("down", 500));
    await expect(
      readDocumentPageWithSubtypeUnion(
        { get: serverError } as unknown as ApiClient,
        { limit: 25, sort }
      )
    ).rejects.toThrow("down");
    expect(serverError).toHaveBeenCalledTimes(1);
  });
});
