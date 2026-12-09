import { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFindMany = vi.hoisted(() => vi.fn());
const mockGetValues = vi.hoisted(() => vi.fn());
const mockReadDependencyCounts = vi.hoisted(() => vi.fn());
const mockReadParentIds = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  withDb: (run: (db: unknown) => unknown) =>
    run({ artifact: { findMany: mockFindMany } }),
}));

vi.mock("@/app/custom-fields/values-service", () => ({
  customFieldValuesService: { getValuesForEntity: mockGetValues },
}));

vi.mock("../document-list-dependency-counts", () => ({
  readDocumentListDependencyCounts: mockReadDependencyCounts,
}));

vi.mock("../document-list-parent-ids", () => ({
  readDocumentListParentIds: mockReadParentIds,
}));

vi.mock("../document-utils", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toDocumentWithProject: (row: { id: string }) =>
    ({ id: row.id, title: row.id }) as DocumentWithProject,
}));

import {
  DOCUMENT_HYDRATION_CHUNK,
  hydrateDocumentList,
} from "../document-list-hydrate";

const ORG_ID = "org-1";

describe("hydrateDocumentList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindMany.mockImplementation(
      ({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve([...where.id.in].reverse().map((id) => ({ id })))
    );
    mockGetValues.mockResolvedValue([]);
    mockReadDependencyCounts.mockResolvedValue(new Map());
    mockReadParentIds.mockResolvedValue(new Map());
  });

  it("returns early without reading rows or custom fields when there are no ids", async () => {
    const result = await hydrateDocumentList([], ORG_ID, {
      withCustomFields: true,
      withDependencyCounts: true,
      withParentIds: false,
    });

    expect(result).toEqual([]);
    expect(mockFindMany).not.toHaveBeenCalled();
    expect(mockGetValues).not.toHaveBeenCalled();
    expect(mockReadDependencyCounts).not.toHaveBeenCalled();
  });

  it("returns rows in the compiled id order, org-scoped, in bounded chunks", async () => {
    const ids = Array.from(
      { length: DOCUMENT_HYDRATION_CHUNK + 2 },
      (_unused, index) => `doc-${index}`
    );

    const result = await hydrateDocumentList(ids, ORG_ID, {
      withCustomFields: false,
      withDependencyCounts: false,
      withParentIds: false,
    });

    expect(result.map((document) => document.id)).toEqual(ids);
    expect(
      mockFindMany.mock.calls.map(([args]) => ({
        count: args.where.id.in.length,
        organizationId: args.where.organizationId,
      }))
    ).toEqual([
      { count: DOCUMENT_HYDRATION_CHUNK, organizationId: ORG_ID },
      { count: 2, organizationId: ORG_ID },
    ]);
    expect(mockGetValues).not.toHaveBeenCalled();
  });

  it("groups custom field values by entityId onto the right documents", async () => {
    const values = [
      { entityId: "doc-1", fieldId: "f1", value: "a" },
      { entityId: "doc-1", fieldId: "f2", value: "b" },
      { entityId: "doc-3", fieldId: "f1", value: "c" },
    ];
    mockGetValues.mockResolvedValue(values);

    const result = await hydrateDocumentList(
      ["doc-1", "doc-2", "doc-3"],
      ORG_ID,
      {
        withCustomFields: true,
        withDependencyCounts: false,
        withParentIds: false,
      }
    );

    expect(mockGetValues).toHaveBeenCalledWith(
      CustomFieldEntityType.Document,
      ["doc-1", "doc-2", "doc-3"],
      ORG_ID
    );
    expect(result.map((document) => document.customFields)).toEqual([
      [values[0], values[1]],
      [],
      [values[2]],
    ]);
  });

  it("reads custom field values in the same bounded chunks as the rows", async () => {
    const ids = Array.from(
      { length: DOCUMENT_HYDRATION_CHUNK + 2 },
      (_unused, index) => `doc-${index}`
    );
    mockGetValues.mockImplementation((_type: unknown, chunk: string[]) =>
      Promise.resolve(
        chunk.map((entityId) => ({ entityId, fieldId: "f1", value: entityId }))
      )
    );

    const result = await hydrateDocumentList(ids, ORG_ID, {
      withCustomFields: true,
      withDependencyCounts: true,
      withParentIds: false,
    });

    expect(
      mockGetValues.mock.calls.map(([type, chunk, organizationId]) => ({
        type,
        count: chunk.length,
        organizationId,
      }))
    ).toEqual([
      {
        type: CustomFieldEntityType.Document,
        count: DOCUMENT_HYDRATION_CHUNK,
        organizationId: ORG_ID,
      },
      {
        type: CustomFieldEntityType.Document,
        count: 2,
        organizationId: ORG_ID,
      },
    ]);
    expect(
      result.map((document) => document.customFields?.[0]?.entityId)
    ).toEqual(ids);
  });

  it("serves each row's own dependency count, org-scoped, in the row chunks (ISS-13603)", async () => {
    const ids = Array.from(
      { length: DOCUMENT_HYDRATION_CHUNK + 2 },
      (_unused, index) => `doc-${index}`
    );
    mockReadDependencyCounts.mockImplementation(
      (_organizationId: string, chunk: string[]) =>
        Promise.resolve(new Map(chunk.map((id, index) => [id, index % 3])))
    );

    const result = await hydrateDocumentList(ids, ORG_ID, {
      withCustomFields: false,
      withDependencyCounts: true,
      withParentIds: false,
    });

    expect(
      mockReadDependencyCounts.mock.calls.map(([organizationId, chunk]) => ({
        organizationId,
        count: chunk.length,
      }))
    ).toEqual([
      { organizationId: ORG_ID, count: DOCUMENT_HYDRATION_CHUNK },
      { organizationId: ORG_ID, count: 2 },
    ]);
    expect(
      result.slice(0, 4).map((document) => document.dependencyCount)
    ).toEqual([0, 1, 2, 0]);
    expect(result.at(-1)?.dependencyCount).toBe(1);
  });

  it("omits the dependency count when the read does not ask for it", async () => {
    const result = await hydrateDocumentList(["doc-1"], ORG_ID, {
      withCustomFields: false,
      withDependencyCounts: false,
      withParentIds: false,
    });

    expect(mockReadDependencyCounts).not.toHaveBeenCalled();
    expect(result[0]).not.toHaveProperty("dependencyCount");
  });

  it("reads the dependency counts alongside the rows, not after them", async () => {
    let releaseRows: (() => void) | undefined;
    mockFindMany.mockImplementation(
      ({ where }: { where: { id: { in: string[] } } }) =>
        new Promise((resolve) => {
          releaseRows = () => resolve(where.id.in.map((id) => ({ id })));
        })
    );
    mockReadDependencyCounts.mockResolvedValue(new Map([["doc-1", 3]]));

    const hydrated = hydrateDocumentList(["doc-1"], ORG_ID, {
      withCustomFields: false,
      withDependencyCounts: true,
      withParentIds: false,
    });
    await vi.waitFor(() => expect(mockFindMany).toHaveBeenCalledTimes(1));

    expect(mockReadDependencyCounts).toHaveBeenCalledWith(ORG_ID, ["doc-1"]);
    releaseRows?.();
    expect((await hydrated)[0]?.dependencyCount).toBe(3);
  });

  it("serves a child's parent and omits the field on a root (ISS-14196)", async () => {
    mockReadParentIds.mockResolvedValue(new Map([["doc-2", "doc-1"]]));

    const result = await hydrateDocumentList(["doc-1", "doc-2"], ORG_ID, {
      withCustomFields: false,
      withDependencyCounts: false,
      withParentIds: true,
    });

    expect(mockReadParentIds).toHaveBeenCalledWith(ORG_ID, ["doc-1", "doc-2"]);
    expect(result[0]).not.toHaveProperty("parentArtifactId");
    expect(result[1]?.parentArtifactId).toBe("doc-1");
  });

  it("skips the parent read when the list arm renders no tree (ISS-14196)", async () => {
    const result = await hydrateDocumentList(["doc-1"], ORG_ID, {
      withCustomFields: false,
      withDependencyCounts: false,
      withParentIds: false,
    });

    expect(mockReadParentIds).not.toHaveBeenCalled();
    expect(result[0]).not.toHaveProperty("parentArtifactId");
  });
});
