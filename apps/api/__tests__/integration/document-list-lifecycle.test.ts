import {
  DOCUMENT_LIST_DEFAULT_RECENCY_DAYS,
  DocumentListRecency,
  DocumentStatus,
} from "@repo/api/src/types/document";
import { ProjectStatus } from "@repo/api/src/types/project";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import type { DocumentListQueryOptions } from "@/app/documents/document-list-options";
import { documentListService } from "@/app/documents/document-list-service";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const DAY_MS = 86_400_000;
const WELL_OUTSIDE_WINDOW_DAYS = DOCUMENT_LIST_DEFAULT_RECENCY_DAYS * 2;

describe.skipIf(!hasDatabase)(
  "Document list lifecycle filters (FEA-1626)",
  () => {
    it("excludes archived-project rows, keeps project-less rows, and windows by updatedAt", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const activeProjectId = await createTestProject(
          organizationId,
          user.id
        );
        const archivedProjectId = await createTestProject(
          organizationId,
          user.id,
          { status: ProjectStatus.Archived }
        );

        const inActive = await seedAssignedDocument({
          organizationId,
          assigneeId: user.id,
          projectId: activeProjectId,
          name: "In an active project",
        });
        const inArchived = await seedAssignedDocument({
          organizationId,
          assigneeId: user.id,
          projectId: archivedProjectId,
          name: "In an archived project",
        });
        const projectLess = await seedAssignedDocument({
          organizationId,
          assigneeId: user.id,
          projectId: null,
          name: "Org-level, no project at all",
        });
        const stale = await seedAssignedDocument({
          organizationId,
          assigneeId: user.id,
          projectId: activeProjectId,
          name: "Untouched for months",
        });
        await ageArtifact(stale, WELL_OUTSIDE_WINDOW_DAYS);

        const listOptions = {
          organizationId,
          assigneeId: user.id,
          limit: 50,
          recencyDays: DOCUMENT_LIST_DEFAULT_RECENCY_DAYS,
          includeArchivedProjects: false,
        };
        const defaulted = await itemsOf(listOptions);
        const defaultedIds = defaulted.map((item) => item.id);

        expect(defaultedIds).toContain(projectLess);
        expect(defaultedIds).toContain(inActive);
        expect(defaultedIds).not.toContain(inArchived);
        expect(defaultedIds).not.toContain(stale);
        expect(await totalOf(listOptions)).toBe(defaulted.length);

        const everythingOptions = {
          ...listOptions,
          recencyDays: DocumentListRecency.All,
          includeArchivedProjects: true,
        };
        const everythingIds = (await itemsOf(everythingOptions)).map(
          (item) => item.id
        );

        expect(everythingIds).toContain(inArchived);
        expect(everythingIds).toContain(stale);
        expect(everythingIds).toContain(projectLess);
        expect(await totalOf(everythingOptions)).toBe(4);
      });
    });

    it("leaves a request that omits the new params reading every row", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const archivedProjectId = await createTestProject(
          organizationId,
          user.id,
          { status: ProjectStatus.Archived }
        );

        const inArchived = await seedAssignedDocument({
          organizationId,
          assigneeId: user.id,
          projectId: archivedProjectId,
          name: "In an archived project",
        });
        const stale = await seedAssignedDocument({
          organizationId,
          assigneeId: user.id,
          projectId: archivedProjectId,
          name: "Untouched for months",
        });
        await ageArtifact(stale, WELL_OUTSIDE_WINDOW_DAYS);

        const unbounded = await totalOf({
          organizationId,
          assigneeId: user.id,
        });
        const legacyPaged = await totalOf({
          organizationId,
          assigneeId: user.id,
          limit: 50,
        });

        expect(unbounded).toBe(2);
        expect(legacyPaged).toBe(2);
        expect(inArchived).toBeTruthy();
      });
    });
  }
);

async function seedAssignedDocument(input: {
  organizationId: string;
  assigneeId: string;
  projectId: string | null;
  name: string;
}): Promise<string> {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: input.organizationId,
        projectId: input.projectId,
        type: ArtifactType.DOCUMENT,
        subtype: ArtifactSubtype.PRD,
        name: input.name,
        status: DocumentStatus.Draft,
        assigneeId: input.assigneeId,
      },
    })
  );
  return artifact.id;
}

async function ageArtifact(artifactId: string, days: number): Promise<void> {
  const agedAt = new Date(Date.now() - days * DAY_MS);
  await withDb(
    (db) =>
      db.$executeRaw`UPDATE artifacts SET updated_at = ${agedAt} WHERE id = ${artifactId}::uuid`
  );
}

async function totalOf(options: DocumentListQueryOptions): Promise<number> {
  const page = await documentListService.readPageInSnapshot(
    options,
    new Date()
  );
  if (!page.ok) {
    throw new Error(`document list refused: ${page.error}`);
  }
  return page.value.total;
}

async function itemsOf(options: DocumentListQueryOptions) {
  const page = await documentListService.readPageInSnapshot(
    options,
    new Date()
  );
  return page.ok ? page.value.items : [];
}
