import { randomUUID } from "node:crypto";
import { BatchItemFailureCode } from "@repo/api/src/types/batch-mutation-result";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  readArtifactProjectId,
  resultFor,
} from "@/__tests__/support/integration/batch-item-results.test-helpers";
import { sessionBulkAssignItemService } from "@/app/agent-sessions/session-bulk-assign-item-service";
import { AgentSessionBulkAssignField } from "@/app/agent-sessions/write-contract";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestSessionDetail,
  createTestUser,
} from "../utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const organizations = createCommittedTestOrganizationTracker();

type World = {
  organizationId: string;
  userId: string;
  otherUserId: string;
  projectId: string;
};

async function seedWorld(): Promise<World> {
  const organizationId = await organizations.create();
  const [user, otherUser] = await Promise.all([
    createTestUser(organizationId),
    createTestUser(organizationId),
  ]);
  const projectId = await createTestProject(organizationId, user.id);
  return {
    organizationId,
    userId: user.id,
    otherUserId: otherUser.id,
    projectId,
  };
}

function seedSession(world: World, label: string): Promise<string> {
  return createTestSessionDetail({
    organizationId: world.organizationId,
    userId: world.userId,
    label,
  });
}

function seedSessionWithoutDetail(
  world: World,
  label: string
): Promise<string> {
  return withDb(async (db) => {
    const session = await db.artifact.create({
      data: {
        organizationId: world.organizationId,
        type: ArtifactType.SESSION,
        name: `session-${label}-${randomUUID().slice(0, 8)}`,
        status: SESSION_STATUS.ACTIVE,
      },
      select: { id: true },
    });
    return session.id;
  });
}

describe.skipIf(!hasDatabase)(
  "ISS-9464 bulk-assign v2 all-or-nothing against real Postgres",
  () => {
    afterEach(() => organizations.cleanup());

    it("writes nothing and names the unreachable id when assigning a project", async () => {
      const [world, foreign] = await Promise.all([seedWorld(), seedWorld()]);
      const [reachable, alsoReachable, foreignSession] = await Promise.all([
        seedSession(world, "reachable"),
        seedSession(world, "also-reachable"),
        seedSession(foreign, "foreign"),
      ]);

      const result = await sessionBulkAssignItemService.bulkAssign({
        organizationId: world.organizationId,
        sessionIds: [reachable, foreignSession, alsoReachable],
        field: AgentSessionBulkAssignField.Project,
        value: world.projectId,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(resultFor(result.value.results, foreignSession)).toMatchObject({
        id: foreignSession,
        status: 404,
        code: BatchItemFailureCode.ArtifactsNotFound,
      });
      for (const id of [reachable, alsoReachable]) {
        expect(resultFor(result.value.results, id)).toMatchObject({
          id,
          status: 424,
          code: BatchItemFailureCode.BatchRefused,
        });
      }

      await expect(readArtifactProjectId(reachable)).resolves.toBeNull();
      await expect(readArtifactProjectId(alsoReachable)).resolves.toBeNull();
      await expect(readArtifactProjectId(foreignSession)).resolves.toBeNull();
    });

    it("writes no project, names the unreachable id, and refuses a session with no detail row as a sibling", async () => {
      const [world, foreign] = await Promise.all([seedWorld(), seedWorld()]);
      const [reachable, detachedSession, foreignSession] = await Promise.all([
        seedSession(world, "project-reachable"),
        seedSessionWithoutDetail(world, "project-detached"),
        seedSession(foreign, "project-foreign"),
      ]);

      const result = await sessionBulkAssignItemService.bulkAssign({
        organizationId: world.organizationId,
        sessionIds: [reachable, foreignSession, detachedSession],
        field: AgentSessionBulkAssignField.Project,
        value: world.projectId,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(resultFor(result.value.results, foreignSession)).toMatchObject({
        id: foreignSession,
        status: 404,
        code: BatchItemFailureCode.ArtifactsNotFound,
      });
      for (const id of [reachable, detachedSession]) {
        expect(resultFor(result.value.results, id)).toMatchObject({
          id,
          status: 424,
          code: BatchItemFailureCode.BatchRefused,
        });
      }

      for (const id of [reachable, detachedSession, foreignSession]) {
        await expect(readArtifactProjectId(id)).resolves.toBeNull();
      }
    });

    it("assigns the project of a session with no detail row", async () => {
      const world = await seedWorld();
      const [reachable, detachedSession] = await Promise.all([
        seedSession(world, "project-applied"),
        seedSessionWithoutDetail(world, "project-applied-detached"),
      ]);

      const result = await sessionBulkAssignItemService.bulkAssign({
        organizationId: world.organizationId,
        sessionIds: [reachable, detachedSession],
        field: AgentSessionBulkAssignField.Project,
        value: world.projectId,
      });

      expect(result.ok).toBe(true);
      for (const id of [reachable, detachedSession]) {
        await expect(readArtifactProjectId(id)).resolves.toBe(world.projectId);
      }
    });
  }
);
