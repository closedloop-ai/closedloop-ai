import { ArtifactType, withDb } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  resolveManuallyOrderedPageDescendants,
  resolvePageExternalParents,
  resolveRootPage,
} from "@/app/artifacts/assigned-artifact-tree-root-page";
import { assignedArtifactTreeService } from "@/app/artifacts/assigned-artifact-tree-service";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";
import {
  hasDatabase,
  link,
  PAGE_SIZE,
  seedArtifact,
} from "./assigned-tree-page-helpers";

const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!hasDatabase)(
  "ISS-12756 non-task types off the tree (Postgres)",
  () => {
    it("omits a session child from the PAGED descendant walk, keeping its sibling", async () => {
      const organizationId = await organizations.create();
      const assignee = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, assignee.id, {
        name: "Sessions Paged",
      });
      const base = { organizationId, createdById: assignee.id, projectId };

      const anchor = await seedArtifact({
        ...base,
        assigneeId: assignee.id,
        name: "assigned-anchor",
      });
      const session = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "session-child",
        type: ArtifactType.SESSION,
      });
      const document = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "document-child",
      });
      await link(organizationId, anchor.id, session.id);
      await link(organizationId, anchor.id, document.id);

      const page = await resolveRootPage({
        assigneeId: assignee.id,
        organizationId,
        viewerUserId: assignee.id,
        limit: PAGE_SIZE,
        offset: 0,
      });
      const descendants = await resolveManuallyOrderedPageDescendants({
        organizationId,
        rootIds: page.ids,
      });
      const reached = descendants.map((row) => row.id);

      expect(reached).toContain(document.id);
      expect(reached).not.toContain(session.id);
    });

    it("does not descend THROUGH a session to reach what hangs off it", async () => {
      const organizationId = await organizations.create();
      const assignee = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, assignee.id, {
        name: "Sessions Bridge",
      });
      const base = { organizationId, createdById: assignee.id, projectId };

      const anchor = await seedArtifact({
        ...base,
        assigneeId: assignee.id,
        name: "bridge-anchor",
      });
      const session = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "bridge-session",
        type: ArtifactType.SESSION,
      });
      const beyond = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "beyond-the-session",
      });
      const direct = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "direct-child",
      });
      await link(organizationId, anchor.id, session.id);
      await link(organizationId, session.id, beyond.id);
      await link(organizationId, anchor.id, direct.id);

      const page = await resolveRootPage({
        assigneeId: assignee.id,
        organizationId,
        viewerUserId: assignee.id,
        limit: PAGE_SIZE,
        offset: 0,
      });
      const reached = (
        await resolveManuallyOrderedPageDescendants({
          organizationId,
          rootIds: page.ids,
        })
      ).map((row) => row.id);

      expect(reached).toContain(direct.id);
      expect(reached).not.toContain(session.id);
      expect(reached).not.toContain(beyond.id);
    });

    it("omits a session from the UNPAGED read the shipped service returns", async () => {
      const organizationId = await organizations.create();
      const assignee = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, assignee.id, {
        name: "Sessions Unpaged",
      });
      const base = { organizationId, createdById: assignee.id, projectId };

      const anchor = await seedArtifact({
        ...base,
        assigneeId: assignee.id,
        name: "unpaged-anchor",
      });
      const session = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "unpaged-session",
        type: ArtifactType.SESSION,
      });
      const document = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "unpaged-document",
      });
      await link(organizationId, anchor.id, session.id);
      await link(organizationId, anchor.id, document.id);

      const tree =
        await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
          assignee.id,
          organizationId,
          assignee.id
        );
      const everyId = tree.nodes.flatMap((node) => [
        node.root.id,
        ...node.children.map((child) => child.id),
      ]);

      expect(everyId).toContain(anchor.id);
      expect(everyId).toContain(document.id);
      expect(everyId).not.toContain(session.id);
    });

    it("omits a session surfaced as a cross-project EXTERNAL parent", async () => {
      const organizationId = await organizations.create();
      const assignee = await createTestUser(organizationId);
      const projectA = await createTestProject(organizationId, assignee.id, {
        name: "Sessions External A",
      });
      const projectB = await createTestProject(organizationId, assignee.id, {
        name: "Sessions External B",
      });

      const child = await seedArtifact({
        organizationId,
        createdById: assignee.id,
        projectId: projectA,
        assigneeId: assignee.id,
        name: "external-child",
      });
      const sessionParent = await seedArtifact({
        organizationId,
        createdById: assignee.id,
        projectId: projectB,
        assigneeId: null,
        name: "external-session-parent",
        type: ArtifactType.SESSION,
      });
      const documentParent = await seedArtifact({
        organizationId,
        createdById: assignee.id,
        projectId: projectB,
        assigneeId: null,
        name: "external-document-parent",
      });
      await link(organizationId, sessionParent.id, child.id);
      await link(organizationId, documentParent.id, child.id);

      const externals = await resolvePageExternalParents({
        organizationId,
        nodeIds: [child.id],
      });
      const parentIds = externals.map((edge) => edge.parentId);

      expect(parentIds).toContain(documentParent.id);
      expect(parentIds).not.toContain(sessionParent.id);
    });

    it("leaves an assigned session out of the anchor set, as it already did", async () => {
      const organizationId = await organizations.create();
      const assignee = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, assignee.id, {
        name: "Sessions Anchor",
      });
      const base = { organizationId, createdById: assignee.id, projectId };

      const assignedSession = await seedArtifact({
        ...base,
        assigneeId: assignee.id,
        name: "assigned-session",
        type: ArtifactType.SESSION,
      });
      const assignedDocument = await seedArtifact({
        ...base,
        assigneeId: assignee.id,
        name: "assigned-document",
      });

      const page = await resolveRootPage({
        assigneeId: assignee.id,
        organizationId,
        viewerUserId: assignee.id,
        limit: PAGE_SIZE,
        offset: 0,
      });

      expect(page.ids).toContain(assignedDocument.id);
      expect(page.ids).not.toContain(assignedSession.id);
      expect(page.total).toBe(1);
      const seeded = await withDb((db) =>
        db.artifact.count({ where: { organizationId } })
      );
      expect(seeded).toBe(2);
    });

    it("omits a BRANCH child, and the documents that hang off it", async () => {
      const organizationId = await organizations.create();
      const assignee = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, assignee.id, {
        name: "Branches Paged",
      });
      const base = { organizationId, createdById: assignee.id, projectId };

      const anchor = await seedArtifact({
        ...base,
        assigneeId: assignee.id,
        name: "branch-parent-anchor",
      });
      const branch = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "branch-child",
        type: ArtifactType.BRANCH,
      });
      const belowBranch = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "document-below-branch",
      });
      const direct = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "direct-document-child",
      });
      await link(organizationId, anchor.id, branch.id);
      await link(organizationId, branch.id, belowBranch.id);
      await link(organizationId, anchor.id, direct.id);

      const page = await resolveRootPage({
        assigneeId: assignee.id,
        organizationId,
        viewerUserId: assignee.id,
        limit: PAGE_SIZE,
        offset: 0,
      });
      const reached = (
        await resolveManuallyOrderedPageDescendants({
          organizationId,
          rootIds: page.ids,
        })
      ).map((row) => row.id);

      expect(reached).toContain(direct.id);
      expect(reached).not.toContain(branch.id);
      expect(reached).not.toContain(belowBranch.id);
    });

    it("surfaces an assigned anchor whose canonical parent is a branch", async () => {
      const organizationId = await organizations.create();
      const assignee = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, assignee.id, {
        name: "Branch Canonical Parent",
      });
      const base = { organizationId, createdById: assignee.id, projectId };

      const branch = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "canonical-branch-parent",
        type: ArtifactType.BRANCH,
      });
      const anchor = await seedArtifact({
        ...base,
        assigneeId: assignee.id,
        name: "anchor-under-a-branch",
      });
      await link(organizationId, branch.id, anchor.id);

      const page = await resolveRootPage({
        assigneeId: assignee.id,
        organizationId,
        viewerUserId: assignee.id,
        limit: PAGE_SIZE,
        offset: 0,
      });

      expect(page.ids).toEqual([anchor.id]);
      expect(page.total).toBe(1);
    });

    it("omits a branch surfaced as a cross-project EXTERNAL parent", async () => {
      const organizationId = await organizations.create();
      const assignee = await createTestUser(organizationId);
      const projectA = await createTestProject(organizationId, assignee.id, {
        name: "Branch External A",
      });
      const projectB = await createTestProject(organizationId, assignee.id, {
        name: "Branch External B",
      });

      const child = await seedArtifact({
        organizationId,
        createdById: assignee.id,
        projectId: projectA,
        assigneeId: assignee.id,
        name: "branch-external-child",
      });
      const branchParent = await seedArtifact({
        organizationId,
        createdById: assignee.id,
        projectId: projectB,
        assigneeId: null,
        name: "external-branch-parent",
        type: ArtifactType.BRANCH,
      });
      const documentParent = await seedArtifact({
        organizationId,
        createdById: assignee.id,
        projectId: projectB,
        assigneeId: null,
        name: "external-doc-parent-2",
      });
      await link(organizationId, branchParent.id, child.id);
      await link(organizationId, documentParent.id, child.id);

      const parentIds = (
        await resolvePageExternalParents({
          organizationId,
          nodeIds: [child.id],
        })
      ).map((edge) => edge.parentId);

      expect(parentIds).toContain(documentParent.id);
      expect(parentIds).not.toContain(branchParent.id);
    });

    it("omits a branch from the UNPAGED read the shipped service returns", async () => {
      const organizationId = await organizations.create();
      const assignee = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, assignee.id, {
        name: "Branches Unpaged",
      });
      const base = { organizationId, createdById: assignee.id, projectId };

      const anchor = await seedArtifact({
        ...base,
        assigneeId: assignee.id,
        name: "unpaged-branch-anchor",
      });
      const branch = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "unpaged-branch",
        type: ArtifactType.BRANCH,
      });
      const document = await seedArtifact({
        ...base,
        assigneeId: null,
        name: "unpaged-branch-sibling",
      });
      await link(organizationId, anchor.id, branch.id);
      await link(organizationId, anchor.id, document.id);

      const tree =
        await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
          assignee.id,
          organizationId,
          assignee.id
        );
      const everyId = tree.nodes.flatMap((node) => [
        node.root.id,
        ...node.children.map((child) => child.id),
      ]);

      expect(everyId).toContain(anchor.id);
      expect(everyId).toContain(document.id);
      expect(everyId).not.toContain(branch.id);
    });

    it.each([["MANUALLY ORDERED", resolveManuallyOrderedPageDescendants]])(
      "keeps an assigned task under the document parent the climb chose, when an older branch parent exists (%s walk)",
      async (_label, walk) => {
        const organizationId = await organizations.create();
        const assignee = await createTestUser(organizationId);
        const projectId = await createTestProject(organizationId, assignee.id, {
          name: "Branch And Document Parents",
        });
        const base = { organizationId, createdById: assignee.id, projectId };

        const root = await seedArtifact({
          ...base,
          assigneeId: null,
          name: "two-parent-root",
        });
        const documentParent = await seedArtifact({
          ...base,
          assigneeId: null,
          name: "two-parent-document-parent",
        });
        const branchParent = await seedArtifact({
          ...base,
          assigneeId: null,
          name: "two-parent-branch-parent",
          type: ArtifactType.BRANCH,
        });
        const task = await seedArtifact({
          ...base,
          assigneeId: assignee.id,
          name: "two-parent-assigned-task",
        });
        await link(organizationId, branchParent.id, task.id);
        await link(organizationId, root.id, documentParent.id);
        await link(organizationId, documentParent.id, task.id);

        const page = await resolveRootPage({
          assigneeId: assignee.id,
          organizationId,
          viewerUserId: assignee.id,
          limit: PAGE_SIZE,
          offset: 0,
        });
        const reached = (await walk({ organizationId, rootIds: page.ids })).map(
          (row) => row.id
        );

        expect(page.ids).toEqual([root.id]);
        expect(reached).toContain(task.id);
      }
    );
  }
);
