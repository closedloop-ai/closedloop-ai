import type { AssignedArtifactTreeResponse } from "@repo/api/src/types/project-tree";
import { withDb } from "@repo/database";
import { afterAll, describe, expect, it } from "vitest";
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

afterAll(() => organizations.cleanup());

describe.skipIf(!hasDatabase)("ISS-14340 assigned tree tags (Postgres)", () => {
  it("carries each node's own-organization tags on the unpaged and paged reads", async () => {
    const fixture = await seedTaggedTree();

    const unpaged =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        fixture.assigneeId,
        fixture.organizationId,
        fixture.assigneeId
      );
    const paged =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTreePage(
        fixture.assigneeId,
        fixture.organizationId,
        fixture.assigneeId,
        { limit: PAGE_SIZE, offset: 0 }
      );

    for (const tree of [unpaged, paged]) {
      expect(tagNamesById(tree)).toEqual(
        new Map([
          [fixture.rootId, [fixture.rootTagName]],
          [fixture.anchorId, [fixture.anchorTagName]],
          [fixture.untaggedId, []],
        ])
      );
    }
  });
});

async function seedTaggedTree() {
  const organizationId = await organizations.create();
  const foreignOrganizationId = await organizations.create();
  const assignee = await createTestUser(organizationId);
  const foreignUser = await createTestUser(foreignOrganizationId);
  const projectId = await createTestProject(organizationId, assignee.id, {
    name: "Assigned Tree Tags",
  });
  const base = { organizationId, createdById: assignee.id, projectId };
  const root = await seedArtifact({
    ...base,
    assigneeId: null,
    name: "tags-root",
  });
  const anchor = await seedArtifact({
    ...base,
    assigneeId: assignee.id,
    name: "tags-anchor",
  });
  const untagged = await seedArtifact({
    ...base,
    assigneeId: assignee.id,
    name: "tags-untagged",
  });
  await link(organizationId, root.id, anchor.id);
  const rootTagName = "iss-14340-root";
  const anchorTagName = "iss-14340-anchor";
  await withDb(async (db) => {
    await db.tag.create({
      data: {
        organizationId,
        name: rootTagName,
        color: "blue",
        createdById: assignee.id,
        tagArtifacts: { create: [{ artifactId: root.id }] },
      },
      select: { id: true },
    });
    await db.tag.create({
      data: {
        organizationId,
        name: anchorTagName,
        color: "green",
        createdById: assignee.id,
        tagArtifacts: { create: [{ artifactId: anchor.id }] },
      },
      select: { id: true },
    });
    await db.tag.create({
      data: {
        organizationId: foreignOrganizationId,
        name: "iss-14340-foreign",
        color: "red",
        createdById: foreignUser.id,
        tagArtifacts: { create: [{ artifactId: anchor.id }] },
      },
      select: { id: true },
    });
  });
  return {
    organizationId,
    assigneeId: assignee.id,
    rootId: root.id,
    anchorId: anchor.id,
    untaggedId: untagged.id,
    rootTagName,
    anchorTagName,
  };
}

function tagNamesById(
  tree: AssignedArtifactTreeResponse
): Map<string, string[] | undefined> {
  return new Map(
    tree.nodes
      .flatMap((node) => [node.root, ...node.children])
      .map((artifact) => [artifact.id, artifact.tags?.map((tag) => tag.name)])
  );
}
