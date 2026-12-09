import { DocumentType } from "@repo/api/src/types/document";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { documentService } from "@/app/documents/document-service";
import { documentVersionService } from "@/app/documents/document-version-service";
import { seedTemplateRow } from "../support/documents/template-row.test-fixtures";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

describe.skipIf(!hasDatabase)("Artifacts Service Integration", () => {
  it("creates artifact with auto-slug generation", async () => {
    await autoRollbackTransaction(async () => {
      const testOrgId = await createTestOrganization();
      const testUser = await createTestUser(testOrgId);
      const testProjectId = await createTestProject(testOrgId, testUser.id);
      const testUserId = testUser.id;

      const artifact = await documentService.create(testOrgId, testUserId, {
        projectId: testProjectId,
        type: "PRD",
        title: "My Feature Requirements",
        content: "Feature details...",
      });

      expect(artifact).not.toBeNull();
      expect(artifact!.slug).toBeDefined();
      expect(artifact!.latestVersion).toBe(1);
      expect(artifact!.title).toBe("My Feature Requirements");
    });
  });

  it("creates an unparented DOC when no project is provided", async () => {
    await autoRollbackTransaction(async () => {
      const testOrgId = await createTestOrganization();
      const testUser = await createTestUser(testOrgId);

      const artifact = await documentService.create(testOrgId, testUser.id, {
        type: DocumentType.Doc,
        title: "Standalone Document",
        content: "Evergreen details...",
      } as Parameters<typeof documentService.create>[2]);

      expect(artifact).toBeDefined();
      expect(artifact).not.toBeNull();
      expect(artifact?.projectId ?? null).toBeNull();
    });
  });

  it("rejects a project-bound PRD create when no project is provided", async () => {
    await autoRollbackTransaction(async () => {
      const testOrgId = await createTestOrganization();
      const testUser = await createTestUser(testOrgId);

      const artifact = await documentService.create(testOrgId, testUser.id, {
        type: DocumentType.Prd,
        title: "Standalone Feature",
        content: "Feature details...",
      } as Parameters<typeof documentService.create>[2]);

      expect(artifact).toBeNull();
    });
  });

  it("creates multiple artifacts each with latestVersion 1", async () => {
    await autoRollbackTransaction(async () => {
      const testOrgId = await createTestOrganization();
      const testUser = await createTestUser(testOrgId);
      const testProjectId = await createTestProject(testOrgId, testUser.id);
      const testUserId = testUser.id;

      const a1 = await documentService.create(testOrgId, testUserId, {
        projectId: testProjectId,
        type: "PRD",
        title: "My Feature",
        content: "Version 1 content",
      });

      expect(a1).not.toBeNull();
      expect(a1!.latestVersion).toBe(1);

      const a2 = await documentService.create(testOrgId, testUserId, {
        projectId: testProjectId,
        type: "PRD",
        title: "My Feature Updated",
        content: "Version 2 content",
      });

      expect(a2).not.toBeNull();
      expect(a2!.latestVersion).toBe(1);
    });
  });

  it("createNewVersion creates a new version of artifact content", async () => {
    await autoRollbackTransaction(async () => {
      const testOrgId = await createTestOrganization();
      const testUser = await createTestUser(testOrgId);
      const testProjectId = await createTestProject(testOrgId, testUser.id);
      const testUserId = testUser.id;

      const original = await documentService.create(testOrgId, testUserId, {
        projectId: testProjectId,
        type: "IMPLEMENTATION_PLAN",
        title: "Original Plan",
        content: "# Original Content\n\nOriginal implementation details",
        status: "APPROVED",
      });

      expect(original).not.toBeNull();

      const updated = await documentVersionService.createNewVersion(
        original!.id,
        testOrgId,
        testUserId,
        "# Updated Content\n\nUpdated implementation details"
      );

      expect(updated).toBeTruthy();
      expect(updated!.title).toBe(original!.title);
      expect(updated!.projectId).toBe(original!.projectId);
      expect(updated!.type).toBe(original!.type);

      const originalAfter = await documentService.findByIdSimple(
        original!.id,
        testOrgId
      );
      expect(originalAfter).not.toBeNull();
    });
  });

  it("findAll filters by type", async () => {
    await autoRollbackTransaction(async () => {
      const testOrgId = await createTestOrganization();
      const testUser = await createTestUser(testOrgId);
      const testProjectId = await createTestProject(testOrgId, testUser.id);
      const testUserId = testUser.id;

      await documentService.create(testOrgId, testUserId, {
        projectId: testProjectId,
        type: "PRD",
        title: "Test PRD",
        content: "PRD content",
      });

      await documentService.create(testOrgId, testUserId, {
        projectId: testProjectId,
        type: "IMPLEMENTATION_PLAN",
        title: "Test Plan",
        content: "Plan content",
      });

      const prds = await documentService.findAll({
        organizationId: testOrgId,
        type: "PRD",
      });

      expect(prds).toHaveLength(1);
      expect(prds[0].type).toBe("PRD");
    });
  });

  it("lists only project-less DOC docs for the org (FEA-4140)", async () => {
    await autoRollbackTransaction(async () => {
      const orgA = await createTestOrganization();
      const userA = await createTestUser(orgA);
      const projectA = await createTestProject(orgA, userA.id);

      const orgB = await createTestOrganization();
      const userB = await createTestUser(orgB);

      const orgLevelDoc = await documentService.create(orgA, userA.id, {
        type: DocumentType.Doc,
        title: "Org A evergreen doc",
        content: "Evergreen content",
      } as Parameters<typeof documentService.create>[2]);

      await documentService.create(orgA, userA.id, {
        projectId: projectA,
        type: DocumentType.Doc,
        title: "Org A project doc",
        content: "Project-scoped content",
      });

      const orgLevelTemplate = await seedTemplateRow(orgA, userA.id);

      expect(orgLevelTemplate).toBeDefined();
      expect(orgLevelTemplate).not.toBeNull();

      await documentService.create(orgB, userB.id, {
        type: DocumentType.Doc,
        title: "Org B evergreen doc",
        content: "Other-org content",
      } as Parameters<typeof documentService.create>[2]);

      const results = await documentService.findAll({
        organizationId: orgA,
        type: DocumentType.Doc,
        unassignedProject: true,
      });

      expect(results).toHaveLength(1);
      expect(results[0].id).toBe(orgLevelDoc?.id);
      expect(results[0].type).toBe(DocumentType.Doc);
      expect(results[0].projectId ?? null).toBeNull();
    });
  });
});
