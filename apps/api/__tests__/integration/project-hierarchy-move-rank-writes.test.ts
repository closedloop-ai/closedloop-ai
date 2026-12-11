import { randomUUID } from "node:crypto";
import { LinkType } from "@repo/api/src/types/artifact";
import {
  ProjectHierarchyOperation,
  ProjectHierarchyPlacement,
  ProjectHierarchySource,
  type ProjectHierarchyTransactionRequest,
} from "@repo/api/src/types/project-hierarchy-transaction";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { createArtifact } from "@/__tests__/support/integration/project-artifact-placement-tenant.test-fixtures";
import { projectHierarchyCompatibilityService } from "@/app/projects/project-hierarchy-compatibility-service";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const organizations = createCommittedTestOrganizationTracker();

type World = {
  organizationId: string;
  projectId: string;
  userId: string;
  ids: Record<string, string>;
};

async function seedRoots(ranks: Record<string, number>): Promise<World> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id, {
    name: "Hierarchy Rank Writes",
  });
  const ids: Record<string, string> = {};
  for (const [name, sortOrder] of Object.entries(ranks)) {
    ids[name] = await createArtifact(
      organizationId,
      user.id,
      projectId,
      name,
      sortOrder
    );
  }
  return { organizationId, projectId, userId: user.id, ids };
}

async function transact(
  world: World,
  request: Omit<
    Extract<ProjectHierarchyTransactionRequest, { operation: "move" }>,
    "operation" | "expectedRevisions" | "idempotencyKey" | "source"
  >
) {
  const actor = { userId: world.userId, authMethod: "session" as const };
  const revision = await projectHierarchyCompatibilityService.getRevision(
    world.projectId,
    world.organizationId,
    actor
  );
  if (!revision) {
    throw new Error("expected a project revision");
  }
  const result = await projectHierarchyCompatibilityService.transact(
    world.projectId,
    world.organizationId,
    actor,
    {
      ...request,
      operation: ProjectHierarchyOperation.Move,
      expectedRevisions: [revision],
      idempotencyKey: randomUUID(),
      source: ProjectHierarchySource.Api,
    }
  );
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value;
}

async function undo(world: World, transactionId: string) {
  const actor = { userId: world.userId, authMethod: "session" as const };
  const revision = await projectHierarchyCompatibilityService.getRevision(
    world.projectId,
    world.organizationId,
    actor
  );
  if (!revision) {
    throw new Error("expected a project revision");
  }
  const result = await projectHierarchyCompatibilityService.transact(
    world.projectId,
    world.organizationId,
    actor,
    {
      operation: ProjectHierarchyOperation.Undo,
      transactionId,
      expectedRevisions: [revision],
      idempotencyKey: randomUUID(),
      source: ProjectHierarchySource.Api,
    }
  );
  if (!result.ok) {
    throw new Error(result.error.message);
  }
}

function rootRanks(world: World) {
  return withDb(async (db) => {
    const rows = await db.artifact.findMany({
      where: {
        organizationId: world.organizationId,
        id: { in: Object.values(world.ids) },
      },
      select: { id: true, sortOrder: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row.sortOrder]));
    return Object.fromEntries(
      Object.entries(world.ids).map(([name, id]) => [name, byId.get(id)])
    );
  });
}

describe.skipIf(!hasDatabase)(
  "hierarchy move rank writes (ISS-13923, Postgres)",
  () => {
    afterEach(async () => {
      await organizations.cleanup();
    });

    it("nests one root without renumbering the other roots", async () => {
      const ranks = { a: 3000, b: 6000, c: 7000, r: 9000, d: 12_000 };
      const world = await seedRoots(ranks);

      const moved = await transact(world, {
        artifactIds: [world.ids.a as string],
        placement: ProjectHierarchyPlacement.Inside,
        targetArtifactId: world.ids.r,
      });

      expect(moved.changedArtifactIds).toEqual([world.ids.a]);
      await expect(rootRanks(world)).resolves.toEqual(ranks);
      const link = await withDb((db) =>
        db.artifactLink.findFirst({
          where: {
            organizationId: world.organizationId,
            sourceId: world.ids.r,
            targetId: world.ids.a,
            linkType: LinkType.Produces,
          },
          select: { sortOrder: true },
        })
      );
      expect(link?.sortOrder).toEqual(expect.any(Number));

      await undo(world, moved.transactionId);
      await expect(rootRanks(world)).resolves.toEqual(ranks);
    });

    it("ranks a nested root among its new siblings without rewriting their links", async () => {
      const world = await seedRoots({
        a: 3000,
        r: 9000,
        e1: 10_000,
        e2: 11_000,
      });
      await withDb((db) =>
        db.artifactLink.createMany({
          data: [
            { child: world.ids.e1, sortOrder: 2000 },
            { child: world.ids.e2, sortOrder: 4000 },
          ].map(({ child, sortOrder }) => ({
            organizationId: world.organizationId,
            sourceId: world.ids.r as string,
            targetId: child as string,
            linkType: LinkType.Produces,
            sortOrder,
          })),
        })
      );

      const moved = await transact(world, {
        artifactIds: [world.ids.a as string],
        placement: ProjectHierarchyPlacement.Inside,
        targetArtifactId: world.ids.r,
      });

      expect(moved.changedArtifactIds).toEqual([world.ids.a]);
      const links = await withDb((db) =>
        db.artifactLink.findMany({
          where: {
            organizationId: world.organizationId,
            sourceId: world.ids.r,
            linkType: LinkType.Produces,
          },
          select: { targetId: true, sortOrder: true },
        })
      );
      expect(
        Object.fromEntries(links.map((link) => [link.targetId, link.sortOrder]))
      ).toEqual({
        [world.ids.a as string]: 1000,
        [world.ids.e1 as string]: 2000,
        [world.ids.e2 as string]: 4000,
      });
    });

    it("writes only the moved root when the destination gap holds it", async () => {
      const world = await seedRoots({ a: 3000, b: 6000, c: 7000, d: 12_000 });

      const moved = await transact(world, {
        artifactIds: [world.ids.d as string],
        placement: ProjectHierarchyPlacement.After,
        targetArtifactId: world.ids.a,
      });

      expect(moved.changedArtifactIds).toEqual([world.ids.d]);
      await expect(rootRanks(world)).resolves.toEqual({
        a: 3000,
        b: 6000,
        c: 7000,
        d: 4500,
      });
    });

    it("renumbers only the changed destination rows when the gap is full", async () => {
      const ranks = { a: 0, b: 1, d: 3000, c: 5000 };
      const world = await seedRoots(ranks);

      const moved = await transact(world, {
        artifactIds: [world.ids.c as string],
        placement: ProjectHierarchyPlacement.After,
        targetArtifactId: world.ids.a,
      });

      await expect(rootRanks(world)).resolves.toEqual({
        a: 0,
        b: 2000,
        d: 3000,
        c: 1000,
      });
      expect([...moved.changedArtifactIds].sort()).toEqual(
        [world.ids.b, world.ids.c].sort()
      );

      await undo(world, moved.transactionId);
      await expect(rootRanks(world)).resolves.toEqual(ranks);
    });
  }
);
