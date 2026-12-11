import { DocumentType } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockWithDbCall } from "../utils/db-helpers";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

import { withDb } from "@repo/database";
import { documentService } from "@/app/documents/document-service";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";

describe("documentService.batchFetchDocumentMeta", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("slugs that exist returns correct mapping", async () => {
    const mockDb = {
      artifact: {
        findMany: vi.fn().mockResolvedValue([
          { slug: "prd-abc", name: "My PRD", subtype: DocumentType.Prd },
          {
            slug: "plan-xyz",
            name: "My Plan",
            subtype: DocumentType.ImplementationPlan,
          },
        ]),
      },
    };
    mockWithDbCall(mockDb);

    const result = await documentService.batchFetchDocumentMeta("org-1", [
      "prd-abc",
      "plan-xyz",
    ]);

    expect(result).toEqual({
      "prd-abc": { title: "My PRD", type: DocumentType.Prd },
      "plan-xyz": { title: "My Plan", type: DocumentType.ImplementationPlan },
    });
    expect(mockDb.artifact.findMany).toHaveBeenCalledWith({
      where: {
        organizationId: "org-1",
        slug: { in: ["prd-abc", "plan-xyz"] },
        type: "DOCUMENT",
        AND: [sourceVisibleArtifactWhere("org-1")],
      },
      select: { slug: true, name: true, subtype: true },
    });
  });

  it("slugs that do not exist are omitted from result", async () => {
    const mockDb = {
      artifact: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { slug: "prd-abc", name: "My PRD", subtype: DocumentType.Prd },
          ]),
      },
    };
    mockWithDbCall(mockDb);

    const result = await documentService.batchFetchDocumentMeta("org-1", [
      "prd-abc",
      "does-not-exist",
    ]);

    expect(result).toEqual({
      "prd-abc": { title: "My PRD", type: DocumentType.Prd },
    });
    expect(result).not.toHaveProperty("does-not-exist");
  });

  it("empty input returns empty object without DB query", async () => {
    const result = await documentService.batchFetchDocumentMeta("org-1", []);

    expect(result).toEqual({});
    expect(withDb).not.toHaveBeenCalled();
  });

  it("input exceeding max slugs throws", async () => {
    const slugs = Array.from({ length: 51 }, (_, i) => `slug-${i}`);
    const mockDb = {
      artifact: {
        findMany: vi.fn(),
      },
    };
    mockWithDbCall(mockDb);

    await expect(
      documentService.batchFetchDocumentMeta("org-1", slugs)
    ).rejects.toThrow("batchFetchDocumentMeta: too many slugs");
    expect(mockDb.artifact.findMany).not.toHaveBeenCalled();
  });

  it("slugs from a different organization are absent from returned map", async () => {
    const mockDb = {
      artifact: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { slug: "prd-abc", name: "Org 1 PRD", subtype: DocumentType.Prd },
          ]),
      },
    };
    mockWithDbCall(mockDb);

    const result = await documentService.batchFetchDocumentMeta("org-1", [
      "prd-abc",
      "other-org-slug",
    ]);

    expect(result).toEqual({
      "prd-abc": { title: "Org 1 PRD", type: DocumentType.Prd },
    });
    expect(result).not.toHaveProperty("other-org-slug");
    expect(mockDb.artifact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: "org-1" }),
      })
    );
  });
});
