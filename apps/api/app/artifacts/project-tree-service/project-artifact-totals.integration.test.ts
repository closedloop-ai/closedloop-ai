import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ProjectTreeCategory } from "@repo/api/src/types/project-tree";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { projectTreeService } from "../project-tree-service";
import { readProjectArtifactTotals } from "./project-artifact-totals";
import { readBoundedProjectHierarchy } from "./project-hierarchy-read";

const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)(
  "project artifact totals (Postgres, ISS-14609)",
  () => {
    afterEach(async () => {
      await organizations.cleanup();
    });

    it("counts the project's whole population per category, past any root page", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const otherProjectId = await createTestProject(organizationId, user.id);
      await seed(organizationId, projectId, [
        [ArtifactType.DOCUMENT, ArtifactSubtype.PRD],
        [ArtifactType.DOCUMENT, ArtifactSubtype.FEATURE],
        [ArtifactType.DOCUMENT, ArtifactSubtype.FEATURE],
        [ArtifactType.DOCUMENT, ArtifactSubtype.IMPLEMENTATION_PLAN],
        [ArtifactType.BRANCH, null],
        [ArtifactType.BRANCH, null],
        [ArtifactType.BRANCH, null],
      ]);
      await seed(organizationId, otherProjectId, [
        [ArtifactType.DOCUMENT, ArtifactSubtype.FEATURE],
      ]);

      const totals = await readProjectArtifactTotals(projectId, organizationId);
      expect(totals).toEqual({
        all: 7,
        [ProjectTreeCategory.Prds]: 1,
        [ProjectTreeCategory.Features]: 2,
        [ProjectTreeCategory.Plans]: 1,
        [ProjectTreeCategory.Branches]: 3,
      });

      const whole = await withDb.tx((tx) =>
        readBoundedProjectHierarchy(tx, projectId, organizationId, {
          hierarchy: true,
          limit: 100,
        })
      );
      expect(whole.state.artifactsById.size).toBe(totals.all);
      const firstPage = await withDb.tx((tx) =>
        readBoundedProjectHierarchy(tx, projectId, organizationId, {
          hierarchy: true,
          limit: 2,
        })
      );
      expect(firstPage.window.rootIds).toHaveLength(2);

      const firstRead = await projectTreeService.getProjectTree(
        projectId,
        organizationId,
        { hierarchy: true, limit: 2 }
      );
      expect(firstRead.artifactTotals).toEqual(totals);
      const cursor = firstRead.hierarchy?.rootNextCursor;
      expect(cursor).toBeTruthy();
      const nextRead = await projectTreeService.getProjectTree(
        projectId,
        organizationId,
        { hierarchy: true, limit: 2, rootCursor: cursor }
      );
      expect(nextRead).not.toHaveProperty("artifactTotals");

      const detailedRead = await projectTreeService.getProjectTreeWithDetails(
        projectId,
        organizationId,
        { hierarchy: true, limit: 2 }
      );
      expect(detailedRead.artifactTotals).toEqual(totals);
    });

    it("never counts another organization's artifacts", async () => {
      const organizationId = await organizations.create();
      const otherOrganizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      await seed(organizationId, projectId, [
        [ArtifactType.DOCUMENT, ArtifactSubtype.PRD],
      ]);

      expect(
        (await readProjectArtifactTotals(projectId, otherOrganizationId)).all
      ).toBe(0);
      expect(
        (await readProjectArtifactTotals(projectId, organizationId)).all
      ).toBe(1);
    });
  }
);

async function seed(
  organizationId: string,
  projectId: string,
  rows: readonly [ArtifactType, ArtifactSubtype | null][]
) {
  await withDb((db) =>
    db.artifact.createMany({
      data: rows.map(([type, subtype], index) => ({
        organizationId,
        projectId,
        type,
        subtype,
        name: `Artifact ${index}`,
        status:
          type === ArtifactType.BRANCH
            ? BranchStatus.Open
            : DocumentStatus.Draft,
        sortOrder: index,
      })),
    })
  );
}
