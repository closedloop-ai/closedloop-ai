import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  ArtifactType: {
    DOCUMENT: "DOCUMENT",
    BRANCH: "BRANCH",
    DEPLOYMENT: "DEPLOYMENT",
  },
  DocumentStatus: {
    Draft: "DRAFT",
  },
}));

vi.mock("@/app/documents/document-version-service", () => ({
  documentVersionService: {
    getLatest: vi.fn(),
    createVersion: vi.fn(),
  },
}));

import { withDb } from "@repo/database";
import { documentVersionService } from "@/app/documents/document-version-service";
import { documentTemplatesService } from "@/app/templates/service";

const mockWithDb = withDb as unknown as Mock;
const mockWithDbTx = (withDb as unknown as { tx: Mock }).tx;
const mockGetLatest = documentVersionService.getLatest as Mock;
const mockCreateVersion = documentVersionService.createVersion as Mock;

function mockDb(db: Record<string, unknown>) {
  const client = { $executeRaw: vi.fn().mockResolvedValue(1), ...db };
  mockWithDb.mockImplementation(
    async (fn: (db: Record<string, unknown>) => unknown) => fn(client)
  );
  mockWithDbTx.mockImplementation(
    async (fn: (tx: Record<string, unknown>) => unknown) => fn(client)
  );
  return client;
}

describe("documentTemplatesService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("findOrgTemplate", () => {
    it("returns the template document when one exists for the type", async () => {
      mockDb({
        artifact: {
          findFirst: vi.fn().mockResolvedValue({
            id: "tmpl-1",
            organizationId: "org-1",
            type: "DOCUMENT",
            subtype: "TEMPLATE",
            name: "PRD Template",
            slug: "tmpl-prd",
            status: "DRAFT",
            createdById: "u-1",
            assigneeId: null,
            sortOrder: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
            assignee: null,
            document: {
              templateForType: "PRD",
              latestVersion: 1,
              fileName: null,
              approverId: null,
              approver: null,
            },
          }),
        },
      });

      const result = await documentTemplatesService.findOrgTemplate(
        "org-1",
        "PRD" as never
      );

      expect(result).not.toBeNull();
      expect(result?.id).toBe("tmpl-1");
      expect(result?.title).toBe("PRD Template");
    });

    it("returns null when no template exists for the type", async () => {
      mockDb({
        artifact: { findFirst: vi.fn().mockResolvedValue(null) },
      });

      const result = await documentTemplatesService.findOrgTemplate(
        "org-1",
        "PRD" as never
      );

      expect(result).toBeNull();
    });

    it("scopes the query by organizationId + DOCUMENT type + templateForType", async () => {
      const findFirst = vi.fn().mockResolvedValue(null);
      mockDb({ artifact: { findFirst } });

      await documentTemplatesService.findOrgTemplate("org-1", "PRD" as never);

      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            type: "DOCUMENT",
            organizationId: "org-1",
            document: { templateForType: "PRD" },
          }),
        })
      );
    });
  });

  describe("ensureDefaultTemplates", () => {
    it("FAST PATH: returns without opening a txn or taking the lock when the template AND its version already exist (ISS-4532 pool-exhaustion fix)", async () => {
      const findFirstDetail = vi.fn().mockResolvedValue({
        artifactId: "tmpl-1",
        versions: [{ id: "ver-1" }],
      });
      const createArtifact = vi.fn();
      const client = mockDb({
        documentDetail: { findFirst: findFirstDetail },
        artifact: { create: createArtifact },
      });

      await documentTemplatesService.ensureDefaultTemplates("org-1", "user-1");

      expect(mockWithDb).toHaveBeenCalledTimes(1);
      expect(mockWithDbTx).not.toHaveBeenCalled();
      expect(client.$executeRaw as Mock).not.toHaveBeenCalled();
      expect(createArtifact).not.toHaveBeenCalled();
      expect(mockCreateVersion).not.toHaveBeenCalled();
    });

    it("skips creation when a PRD template already exists, but seeds the version when missing", async () => {
      const findFirstDetail = vi.fn().mockResolvedValue({
        artifactId: "tmpl-existing",
        versions: [],
      });
      const createArtifact = vi.fn();

      mockDb({
        documentDetail: { findFirst: findFirstDetail },
        artifact: { create: createArtifact },
      });

      mockGetLatest.mockResolvedValue(null);
      mockCreateVersion.mockResolvedValue({ id: "ver-1" });

      await documentTemplatesService.ensureDefaultTemplates("org-1", "user-1");

      expect(mockWithDbTx).toHaveBeenCalledTimes(1);
      expect(findFirstDetail).toHaveBeenCalled();
      expect(createArtifact).not.toHaveBeenCalled();
      expect(mockCreateVersion).toHaveBeenCalledWith(
        "tmpl-existing",
        "org-1",
        null,
        expect.any(String)
      );
    });

    it("does not seed a version when one already exists (in-txn re-check)", async () => {
      mockDb({
        documentDetail: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce({ artifactId: "tmpl-1", versions: [] })
            .mockResolvedValue({ artifactId: "tmpl-1" }),
        },
        artifact: { create: vi.fn() },
      });

      mockGetLatest.mockResolvedValue({
        id: "ver-1",
        content: "existing",
      });

      await documentTemplatesService.ensureDefaultTemplates("org-1", "user-1");

      expect(mockWithDbTx).toHaveBeenCalledTimes(1);
      expect(mockCreateVersion).not.toHaveBeenCalled();
    });

    it("seeds inside one txn under a (org, type) advisory lock, not separate connections (ISS-4532)", async () => {
      const client = mockDb({
        documentDetail: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce({ artifactId: "tmpl-1", versions: [] })
            .mockResolvedValue({ artifactId: "tmpl-1" }),
        },
        artifact: { create: vi.fn() },
      });
      mockGetLatest.mockResolvedValue({ id: "ver-1" });

      await documentTemplatesService.ensureDefaultTemplates("org-1", "user-1");

      expect(mockWithDbTx).toHaveBeenCalledTimes(1);
      expect(mockWithDb).toHaveBeenCalledTimes(1);

      const executeRaw = client.$executeRaw as Mock;
      expect(executeRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = executeRaw.mock.calls[0];
      expect((strings as string[]).join("?")).toContain(
        "pg_advisory_xact_lock"
      );
      expect(values).toContain("document:template-for-type:org-1:PRD");
    });

    it("passes a bounded {maxWait,timeout} to the seed txn (ISS-4532 P2028 guard)", async () => {
      mockDb({
        documentDetail: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce({ artifactId: "tmpl-1", versions: [] })
            .mockResolvedValue({ artifactId: "tmpl-1" }),
        },
        artifact: { create: vi.fn() },
      });
      mockGetLatest.mockResolvedValue({ id: "ver-1" });

      await documentTemplatesService.ensureDefaultTemplates("org-1", "user-1");

      expect(mockWithDbTx).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ maxWait: 5000, timeout: 30_000 })
      );
    });

    it("P2002 on create: recovers in a FRESH lock-reacquiring txn, not the aborted one (ISS-4532 rolling-deploy)", async () => {
      const findFirst = vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ artifactId: "winner-1" });
      const createArtifact = vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("unique"), { code: "P2002" })
        );
      mockGetLatest.mockResolvedValue({ id: "ver-w" });

      mockDb({
        documentDetail: { findFirst },
        artifact: { create: createArtifact },
      });

      await expect(
        documentTemplatesService.ensureDefaultTemplates("org-1", "user-1")
      ).resolves.toBeUndefined();

      expect(createArtifact).toHaveBeenCalledTimes(1);
      expect(mockWithDbTx).toHaveBeenCalledTimes(2);
      expect(mockGetLatest).toHaveBeenCalledWith("winner-1");
      expect(mockCreateVersion).not.toHaveBeenCalled();
    });

    it("P2002 recovery seeds the version under the lock when the winner has none yet", async () => {
      const findFirst = vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ artifactId: "winner-1" });
      const createArtifact = vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("unique"), { code: "P2002" })
        );
      mockGetLatest.mockResolvedValue(null);

      mockDb({
        documentDetail: { findFirst },
        artifact: { create: createArtifact },
      });

      await documentTemplatesService.ensureDefaultTemplates("org-1", "user-1");

      expect(mockCreateVersion).toHaveBeenCalledWith(
        "winner-1",
        "org-1",
        null,
        expect.any(String)
      );
    });

    it("rethrows a non-P2002 create failure", async () => {
      const findFirst = vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      const createArtifact = vi
        .fn()
        .mockRejectedValue(Object.assign(new Error("boom"), { code: "P2003" }));

      mockDb({
        documentDetail: { findFirst },
        artifact: { create: createArtifact },
      });

      await expect(
        documentTemplatesService.ensureDefaultTemplates("org-1", "user-1")
      ).rejects.toThrow("boom");
    });

    it("creates an unparented template + initial version when none exists, and no sentinel project", async () => {
      const findFirstDetail = vi.fn().mockResolvedValue(null);
      const findFirstProject = vi.fn();
      const createProject = vi.fn();
      const createArtifact = vi.fn().mockResolvedValue({ id: "tmpl-new" });

      mockDb({
        documentDetail: { findFirst: findFirstDetail },
        project: {
          findFirst: findFirstProject,
          create: createProject,
        },
        artifact: { create: createArtifact },
      });

      mockGetLatest.mockResolvedValue(null);
      mockCreateVersion.mockResolvedValue({ id: "ver-1" });

      await documentTemplatesService.ensureDefaultTemplates("org-1", "user-1");

      expect(createArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            type: "DOCUMENT",
            subtype: "TEMPLATE",
            templateForType: "PRD",
            organizationId: "org-1",
            projectId: null,
            createdById: "user-1",
          }),
        })
      );
      expect(findFirstProject).not.toHaveBeenCalled();
      expect(createProject).not.toHaveBeenCalled();
      expect(mockCreateVersion).toHaveBeenCalledWith(
        "tmpl-new",
        "org-1",
        null,
        expect.any(String)
      );
    });
  });
});
