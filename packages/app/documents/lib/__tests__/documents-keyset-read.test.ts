import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import { DocumentType } from "@repo/api/src/types/document";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import type { ApiClient } from "@repo/app/shared/api/create-api-client";
import { describe, expect, it, vi } from "vitest";
import {
  type DocumentsKeysetRequest,
  documentsKeysetSearchParams,
  readDocumentsKeysetGroups,
  readDocumentsKeysetPage,
} from "../documents-keyset-read";

const REQUEST: DocumentsKeysetRequest = {
  scope: {
    types: [DocumentType.Doc, DocumentType.Feature],
    recencyDays: 7,
  },
  expression: {
    version: LIST_QUERY_EXPRESSION_VERSION,
    filters: [
      {
        field: "statusKey",
        operator: ListFilterOperator.IsAnyOf,
        values: [ARTIFACT_STATUS_ROOT.InReview],
      },
    ],
    sorts: [{ field: "slug", direction: ListSortDirection.Desc }],
  },
  limit: 25,
};
const PAGE_INFO = {
  capability: LIST_PAGE_CAPABILITY,
  limit: 25,
  now: "2026-10-29T18:00:00.000Z",
};

describe("Documents keyset wire boundary", () => {
  it("serializes a bounded cell read without any legacy filter or offset", () => {
    const params = new URLSearchParams(
      documentsKeysetSearchParams({
        ...REQUEST,
        cursor: "next",
        groupBy: "statusRoot",
        groupKey: ARTIFACT_STATUS_ROOT.Done,
        secondaryGroupBy: "owner",
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
        includeAggregates: false,
        facetFields: ["customField:00000000-0000-4000-8000-000000000001"],
      })
    );

    expect(params.get("pageMode")).toBe(ListPageMode.Keyset);
    expect(params.get("limit")).toBe("25");
    expect(params.get("cursor")).toBe("next");
    expect(params.get("groupBy")).toBe("statusRoot");
    expect(params.get("groupKey")).toBe(ARTIFACT_STATUS_ROOT.Done);
    expect(params.get("secondaryGroupBy")).toBe("owner");
    expect(params.get("secondaryGroupKey")).toBe(LIST_PAGE_EMPTY_GROUP_KEY);
    expect(params.get("includeAggregates")).toBe("false");
    expect(params.getAll("types")).toEqual([
      DocumentType.Doc,
      DocumentType.Feature,
    ]);
    expect(params.get("recencyDays")).toBe("7");
    expect(params.get("offset")).toBeNull();
    expect(params.get("status")).toBeNull();
    expect(params.get("sortBy")).toBeNull();
    expect(JSON.parse(params.get("listQuery") ?? "")).toEqual(
      REQUEST.expression
    );
  });

  it("reads a page with its first-page total, facets and next cursor", async () => {
    const get = vi.fn().mockResolvedValue({
      items: [{ id: "doc-1" }],
      total: 7,
      hasMore: true,
      nextCursor: "next",
      facets: {
        owner: {
          availability: BranchListFacetAvailability.Complete,
          options: [{ value: null, count: 2 }],
        },
      },
      pageInfo: PAGE_INFO,
    });

    const page = await readDocumentsKeysetPage(
      { get } as Pick<ApiClient, "get">,
      REQUEST
    );

    expect(get).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("pageMode=keyset")
    );
    expect(page.items.map((item) => item.id)).toEqual(["doc-1"]);
    expect(page.total).toBe(7);
    expect(page.nextCursor).toBe("next");
    expect(page.facets?.owner?.options).toEqual([{ value: null, count: 2 }]);
  });

  it("reads nested headers, including a null cell, with no row request", async () => {
    const get = vi.fn().mockResolvedValue({
      groups: [
        {
          key: ARTIFACT_STATUS_ROOT.Done,
          count: 2,
          subgroups: [{ key: null, count: 2 }],
        },
      ],
      total: 2,
      pageInfo: PAGE_INFO,
    });

    const groups = await readDocumentsKeysetGroups(
      { get } as Pick<ApiClient, "get">,
      {
        ...REQUEST,
        groupBy: "statusRoot",
        secondaryGroupBy: "owner",
      }
    );

    expect(get).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(`view=${ListPageView.Groups}`)
    );
    expect(groups.groups[0]?.subgroups).toEqual([{ key: null, count: 2 }]);
    expect(groups.total).toBe(2);
  });

  it("rejects a malformed keyset response instead of displaying false empty data", async () => {
    const get = vi.fn().mockResolvedValue({ items: [], hasMore: true });

    await expect(
      readDocumentsKeysetPage({ get } as Pick<ApiClient, "get">, REQUEST)
    ).rejects.toThrow();
  });
});
