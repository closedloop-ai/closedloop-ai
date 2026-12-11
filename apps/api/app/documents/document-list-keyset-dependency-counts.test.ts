import { DocumentType } from "@repo/api/src/types/document";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hydrate: vi.fn(async () => []),
}));
vi.mock("./document-list-custom-field-sql", () => ({
  resolveDocumentListCustomFields: vi.fn(async () => ({
    ok: true,
    fields: {},
  })),
}));
vi.mock("./document-list-definition", () => ({
  DOCUMENT_LIST_ID: "documents",
  documentListDefinition: vi.fn(() => ({})),
}));
vi.mock("./document-list-hydrate", () => ({
  hydrateDocumentList: mocks.hydrate,
}));
vi.mock("@/lib/list-compiler/run-list-page", () => ({
  runListPage: async ({
    hydrate,
  }: {
    hydrate: (ids: string[]) => Promise<unknown>;
  }) => {
    await hydrate(["doc-1"]);
    return { ok: true, page: { items: [], hasMore: false } };
  },
  runListGroups: vi.fn(),
}));

import { readDocumentListKeyset } from "./document-list-keyset";

describe("Documents keyset dependency counts", () => {
  it.each([
    [[DocumentType.Feature], true],
    [[DocumentType.Prd], false],
    [undefined, false],
  ])("for types %j, reads counts: %s", async (types, expected) => {
    mocks.hydrate.mockClear();

    await readDocumentListKeyset(
      { pageMode: ListPageMode.Keyset, limit: 2, types },
      { organizationId: "org-1" }
    );

    expect(mocks.hydrate).toHaveBeenCalledWith(["doc-1"], "org-1", {
      withCustomFields: true,
      withDependencyCounts: expected,
      withParentIds: true,
    });
  });
});
