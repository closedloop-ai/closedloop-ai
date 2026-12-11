import {
  ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import {
  CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES,
  CustomFieldFilterOperator,
  CustomFieldQueryRejection,
} from "@repo/api/src/types/custom-field-list-query";
import {
  DOCUMENT_LIST_MAX_LIMIT,
  DOCUMENT_LIST_MAX_OFFSET,
  DocumentType,
  DocumentTypeInput,
  type DocumentWithProject,
} from "@repo/api/src/types/document";
import { Result } from "@repo/api/src/types/result";
import { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompiledListQuery } from "@/lib/list-compiler/compile-list-query";
import { LIST_PAGE_SNAPSHOT_TX_TIMEOUT_MS } from "@/lib/list-compiler/run-list-page";
import type { DocumentListQueryOptions } from "../document-list-options";

const ORGANIZATION_ID = "org-1";
const ASSIGNEE_ID = "user-1";
const COMPILED = { countSql: Prisma.sql`SELECT 1` } as CompiledListQuery;

const mockWithDbTx = vi.hoisted(() => vi.fn());
const mockCompile = vi.hoisted(() => vi.fn());
const mockReadIds = vi.hoisted(() => vi.fn());
const mockReadCandidates = vi.hoisted(() => vi.fn());
const mockLogWarn = vi.hoisted(() => vi.fn());
const mockCount = vi.hoisted(() => vi.fn());
const mockHydrate = vi.hoisted(() => vi.fn());
const mockSectionPage = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, withDb: Object.assign(vi.fn(), { tx: mockWithDbTx }) };
});

vi.mock("../document-list-offset-read", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    compileDocumentList: mockCompile,
    readDocumentListIds: mockReadIds,
    readDocumentListCandidateIds: mockReadCandidates,
    countDocumentList: mockCount,
  };
});

vi.mock("@repo/observability/log", () => ({ log: { warn: mockLogWarn } }));

vi.mock("../document-list-hydrate", () => ({
  hydrateDocumentList: mockHydrate,
}));

vi.mock("../document-list-sections", () => ({
  resolveDocumentSectionPage: mockSectionPage,
}));

import { documentListService } from "../document-list-service";

function makeItems(count: number): DocumentWithProject[] {
  return Array.from(
    { length: count },
    (_unused, i) => ({ id: `doc-${i}` }) as DocumentWithProject
  );
}

function servePage(rows: number, total: number) {
  const items = makeItems(rows);
  mockReadIds.mockResolvedValue(items.map((item) => item.id));
  mockHydrate.mockResolvedValue(items);
  mockCount.mockResolvedValue(total);
}

async function readPage(
  options: Omit<DocumentListQueryOptions, "organizationId">
) {
  const page = await documentListService.findPageWithCustomFields({
    organizationId: ORGANIZATION_ID,
    ...options,
  });
  if (!page.ok) {
    throw new Error(`refused: ${page.error}`);
  }
  return page.value;
}

async function readArray(
  options: Omit<DocumentListQueryOptions, "organizationId">
) {
  const array = await documentListService.findArrayWithContinuation({
    organizationId: ORGANIZATION_ID,
    ...options,
  });
  if (!array.ok) {
    throw new Error(`refused: ${array.error}`);
  }
  return array.value;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCompile.mockResolvedValue(Result.ok(COMPILED));
  mockWithDbTx.mockImplementation(
    async (callback: () => Promise<unknown>) => await callback()
  );
});

describe("documentListService.findPageWithCustomFields (ISS-4576)", () => {
  it("returns the server's real total, not the page length", async () => {
    servePage(50, 1204);

    const page = await readPage({
      assigneeId: ASSIGNEE_ID,
      limit: 50,
      offset: 0,
    });

    expect(page.total).toBe(1204);
    expect(page.items).toHaveLength(50);
  });

  it("draws the page and the total from ONE compiled predicate and ONE instant", async () => {
    servePage(3, 3);

    await readPage({ assigneeId: ASSIGNEE_ID, limit: 50 });

    expect(mockCompile).toHaveBeenCalledTimes(1);
    expect(mockReadIds.mock.calls[0]?.[0]).toBe(COMPILED);
    expect(mockCount).toHaveBeenCalledWith(COMPILED);
  });

  it("pages the ids with the clamped window and counts the whole population", async () => {
    servePage(50, 1204);

    await readPage({ limit: 50, offset: 500 });

    expect(mockReadIds).toHaveBeenCalledWith(COMPILED, {
      take: 50,
      skip: 500,
    });
    expect(mockCount.mock.calls[0]).toEqual([COMPILED]);
  });

  it("reports hasMore when rows exist beyond the page", async () => {
    servePage(50, 1204);

    const page = await readPage({ limit: 50, offset: 0 });

    expect(page.hasMore).toBe(true);
  });

  it("does not claim a phantom next page when the LAST page fills exactly", async () => {
    servePage(50, 100);

    const page = await readPage({ limit: 50, offset: 50 });

    expect(page.hasMore).toBe(false);
  });

  it("reports the window the server APPLIED after clamping, not what the caller asked for", async () => {
    servePage(0, 0);

    const page = await readPage({
      limit: DOCUMENT_LIST_MAX_LIMIT * 10,
      offset: 0,
    });

    expect(page.limit).toBe(DOCUMENT_LIST_MAX_LIMIT);
  });

  it("serves an offset past DOCUMENT_LIST_MAX_OFFSET as a bounded page at that offset (ISS-11161)", async () => {
    const offset = DOCUMENT_LIST_MAX_OFFSET + 50;
    servePage(100, offset + 500);

    const page = await readPage({ limit: 100, offset });

    expect(mockReadIds).toHaveBeenCalledWith(COMPILED, {
      take: 100,
      skip: offset,
    });
    expect(page.offset).toBe(offset);
    expect(page.hasMore).toBe(true);
  });

  it("reports a null limit and a zero offset for an unbounded read", async () => {
    servePage(3, 3);

    const page = await readPage({});

    expect(page.limit).toBeNull();
    expect(page.offset).toBe(0);
    expect(page.hasMore).toBe(false);
  });

  it("distinguishes a truly empty queue from an out-of-range page", async () => {
    servePage(0, 137);

    const page = await readPage({ limit: 50, offset: 500 });

    expect(page.items).toHaveLength(0);
    expect(page.total).toBe(137);
  });

  it("names the applied types in their persisted spelling", async () => {
    servePage(1, 2);

    const page = await readPage({
      types: [DocumentTypeInput.Issue],
      limit: 1,
    });

    expect(page.appliedTypes).toEqual([DocumentType.Feature]);
  });

  it("reads the page and the count inside ONE RepeatableRead transaction (davetho)", async () => {
    servePage(50, 137);

    await readPage({ limit: 50, offset: 0 });

    expect(mockWithDbTx).toHaveBeenCalledTimes(1);
    expect(mockWithDbTx.mock.calls[0]?.[1]).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: LIST_PAGE_SNAPSHOT_TX_TIMEOUT_MS,
    });
  });

  it("answers a refused custom-field dimension with its legacy rejection code", async () => {
    mockCompile.mockResolvedValue(
      Result.err(CustomFieldQueryRejection.NotFilterable)
    );

    const page = await documentListService.findPageWithCustomFields({
      organizationId: ORGANIZATION_ID,
      customFieldFilters: [
        { fieldId: "field-1", operator: CustomFieldFilterOperator.IsEmpty },
      ],
      limit: 50,
    });

    expect(page).toEqual({
      ok: false,
      error: CustomFieldQueryRejection.NotFilterable,
    });
    expect(mockReadIds).not.toHaveBeenCalled();
  });

  it("pages a grouped read by section over the compiled candidates (ISS-12756)", async () => {
    mockReadCandidates.mockResolvedValue(["doc-0", "doc-1", "doc-2"]);
    mockSectionPage.mockResolvedValue({
      ids: ["doc-2", "doc-0"],
      rowsBefore: 0,
      sections: [{ continued: false, ids: ["doc-2", "doc-0"], total: 2 }],
      total: 3,
      totalPages: 2,
    });
    mockHydrate.mockResolvedValue(makeItems(2));

    const page = await readPage({
      groupBy: ArtifactGroupByMode.Status,
      sectionOrdering: ArtifactSectionOrdering.Vocabulary,
      limit: 2,
      types: [DocumentTypeInput.Issue],
    });

    expect(mockReadCandidates).toHaveBeenCalledWith(COMPILED);
    expect(mockReadIds).not.toHaveBeenCalled();
    expect(mockSectionPage).toHaveBeenCalledWith(
      expect.objectContaining({ candidateIds: ["doc-0", "doc-1", "doc-2"] })
    );
    expect(mockHydrate).toHaveBeenCalledWith(
      ["doc-2", "doc-0"],
      ORGANIZATION_ID,
      {
        withCustomFields: true,
        withDependencyCounts: true,
        withParentIds: false,
      }
    );
    expect(page).toMatchObject({ total: 3, hasMore: true, offset: 0 });
    expect(mockCount).not.toHaveBeenCalled();
  });
});

describe("documentListService.findArrayWithContinuation (ISS-6941)", () => {
  it("reports the whole set with no count query when the read is unbounded", async () => {
    servePage(137, 0);

    const result = await readArray({ assigneeId: ASSIGNEE_ID });

    expect(result.items).toHaveLength(137);
    expect(result.continuation).toEqual({
      total: 137,
      offset: 0,
      pageCount: 137,
      hasMore: false,
    });
    expect(mockReadIds).toHaveBeenCalledWith(COMPILED, { skip: 0 });
    expect(mockCount).not.toHaveBeenCalled();
    expect(mockWithDbTx).not.toHaveBeenCalled();
    expect(mockHydrate.mock.calls[0]?.[2]?.admittedBy).toBe(COMPILED);
  });

  it("reads an unbounded custom-field request in one snapshot", async () => {
    servePage(2, 0);

    await readArray({
      customFieldFilters: [
        { fieldId: "field-1", operator: CustomFieldFilterOperator.IsEmpty },
      ],
    });

    expect(mockWithDbTx).toHaveBeenCalledTimes(1);
    expect(mockCount).not.toHaveBeenCalled();
    expect(mockHydrate.mock.calls[0]?.[2]?.admittedBy).toBeUndefined();
  });

  it("answers an unbounded custom-field snapshot that times out as too broad", async () => {
    mockWithDbTx.mockRejectedValue(
      Object.assign(new Error("Transaction already closed"), { code: "P2028" })
    );

    const result = await documentListService.findArrayWithContinuation({
      organizationId: ORGANIZATION_ID,
      customFieldFilters: [
        { fieldId: "field-1", operator: CustomFieldFilterOperator.IsEmpty },
      ],
    });

    expect(result).toEqual(
      Result.err(CustomFieldQueryRejection.FilterTooBroad)
    );
  });

  it.each([
    [CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES, []],
    [CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES + 1, [ORGANIZATION_ID]],
  ])("logs an unbounded read of %i ids for %j", async (rows, logged) => {
    servePage(rows, 0);

    await readArray({});

    expect(mockLogWarn.mock.calls.map(([, at]) => at.organizationId)).toEqual(
      logged
    );
  });

  it("reports the server's real total and the next offset when the read was capped", async () => {
    servePage(50, 1204);

    const result = await readArray({
      assigneeId: ASSIGNEE_ID,
      limit: 50,
      offset: 100,
    });

    expect(result.items).toHaveLength(50);
    expect(result.continuation).toEqual({
      total: 1204,
      offset: 100,
      pageCount: 50,
      hasMore: true,
    });
    expect(mockWithDbTx).toHaveBeenCalled();
  });

  it("says there is no more once the page reaches the end of the population", async () => {
    servePage(4, 104);

    const result = await readArray({
      assigneeId: ASSIGNEE_ID,
      limit: 50,
      offset: 100,
    });

    expect(result.continuation).toEqual({
      total: 104,
      offset: 100,
      pageCount: 4,
      hasMore: false,
    });
  });

  it("reports a capped read at the ceiling as having more (the filed case)", async () => {
    servePage(DOCUMENT_LIST_MAX_LIMIT, 1101);

    const result = await readArray({
      assigneeId: ASSIGNEE_ID,
      limit: DOCUMENT_LIST_MAX_LIMIT,
      offset: 0,
    });

    expect(result.continuation.hasMore).toBe(true);
    expect(result.continuation.total).toBe(1101);
    expect(result.continuation.pageCount).toBe(DOCUMENT_LIST_MAX_LIMIT);
  });
});

describe("dependency counts follow the requested type", () => {
  it.each([
    ["Issues by the ISSUE alias", { types: [DocumentTypeInput.Issue] }, true],
    ["Issues by the persisted type", { types: [DocumentType.Feature] }, true],
    ["Issues by the singular type", { type: DocumentTypeInput.Issue }, true],
    ["no type", {}, false],
    ["PRDs", { types: [DocumentType.Prd] }, false],
    [
      "Issues mixed with PRDs",
      { types: [DocumentTypeInput.Issue, DocumentType.Prd] },
      false,
    ],
    [
      "Issues narrowed from a mixed list by the singular type",
      {
        type: DocumentType.Feature,
        types: [DocumentType.Feature, DocumentType.Prd],
      },
      true,
    ],
  ] as const)(
    "%s, on the paged, unbounded and grouped arms",
    async (_name, typing, expected) => {
      servePage(2, 2);
      mockReadCandidates.mockResolvedValue(["doc-0", "doc-1"]);
      mockSectionPage.mockResolvedValue({
        ids: ["doc-0", "doc-1"],
        rowsBefore: 0,
        sections: [{ continued: false, ids: ["doc-0", "doc-1"], total: 2 }],
        total: 2,
        totalPages: 1,
      });

      await readPage({ ...typing, limit: 2, offset: 0 });
      await readArray({ ...typing });
      await readPage({
        ...typing,
        groupBy: ArtifactGroupByMode.Status,
        sectionOrdering: ArtifactSectionOrdering.Vocabulary,
        limit: 2,
      });

      expect(
        mockHydrate.mock.calls.map(
          ([, , options]) => options.withDependencyCounts
        )
      ).toEqual([expected, expected, expected]);
    }
  );
});
