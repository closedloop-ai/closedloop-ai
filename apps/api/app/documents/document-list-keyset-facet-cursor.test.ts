import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  definition: vi.fn(() => ({})),
}));
vi.mock("./document-list-custom-field-sql", () => ({
  resolveDocumentListCustomFields: mocks.resolve,
}));
vi.mock("./document-list-definition", () => ({
  DOCUMENT_LIST_ID: "documents",
  documentListDefinition: mocks.definition,
}));
vi.mock("@/lib/list-compiler/run-list-page", () => ({
  runListPage: async ({
    buildDefinition,
  }: {
    buildDefinition: (now: Date) => Promise<unknown>;
  }) => {
    await buildDefinition(new Date("2026-10-29T18:00:00.000Z"));
    return { ok: true, page: { items: [], hasMore: false } };
  },
  runListGroups: vi.fn(),
}));

import { readDocumentListKeyset } from "./document-list-keyset";

const FACET = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}00000000-0000-4000-8000-000000000001`;

describe("Documents cursor facet lookup", () => {
  it("resolves facets on the first page and omits them on a cursor page", async () => {
    mocks.resolve.mockResolvedValue({ ok: true, fields: {} });
    await readDocumentListKeyset(
      { pageMode: ListPageMode.Keyset, limit: 2, facetFields: [FACET] },
      { organizationId: "org-1" }
    );
    await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 2,
        cursor: "cursor",
        facetFields: [FACET],
      },
      { organizationId: "org-1" }
    );
    expect(mocks.resolve.mock.calls[0]?.[2]).toMatchObject({
      facetFields: [FACET],
    });
    expect(mocks.resolve.mock.calls[1]?.[2]).toMatchObject({
      facetFields: undefined,
    });
  });
});
