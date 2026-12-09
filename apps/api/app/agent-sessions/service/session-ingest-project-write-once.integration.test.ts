import { randomUUID } from "node:crypto";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  buildSessionChunk,
  type ChunkSyncContext,
  createComputeTarget,
  ingestChunk,
} from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createTestOrganization,
  createTestProject,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "@/__tests__/utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const EXTERNAL_SESSION_ID = "iss-13749-project-never-filed";
const FIRST_NAME = "fix/first-sync-title";
const RESYNCED_NAME = "fix/resynced-title";
const RESYNCED_UPDATED_AT = "2026-06-10T12:00:00.000Z";
const OLD_DESKTOP_BASE_BRANCH = "main";

type Fixture = {
  context: ChunkSyncContext;
  lineageProjectId: string;
  userProjectId: string;
  artifactId: string;
  sourceArtifactId: string;
};

describeIfDb("ISS-13749: ingest never files a session into a project", () => {
  it("accepts an old payload carrying lineage and leaves the new session unfiled", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession();

      await expect(readProjectId(fixture.artifactId)).resolves.toBeNull();
      await expect(readRetiredColumns(fixture.artifactId)).resolves.toEqual({
        sourceArtifactId: null,
        baseBranch: null,
      });
    });
  });

  it("leaves a user-filed session's project alone on a later sync", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession();
      await withDb((db) =>
        db.artifact.update({
          where: { id: fixture.artifactId },
          data: { projectId: fixture.userProjectId },
          select: { id: true },
        })
      );

      await resync(fixture);

      const stored = await readArtifact(fixture.artifactId);
      expect(stored.name).toBe(RESYNCED_NAME);
      expect(stored.projectId).toBe(fixture.userProjectId);
    });
  });

  it("leaves an unfiled session unfiled on a later sync that still names lineage", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession();

      await resync(fixture);

      const stored = await readArtifact(fixture.artifactId);
      expect(stored.name).toBe(RESYNCED_NAME);
      expect(stored.projectId).toBeNull();
      expect(stored.projectId).not.toBe(fixture.lineageProjectId);
    });
  });
});

async function importSession(): Promise<Fixture> {
  const organizationId = await createTestOrganization();
  const uploader = await createTestUser(organizationId);
  const [lineageProjectId, userProjectId, computeTargetId] = await Promise.all([
    createTestProject(organizationId, uploader.id, { name: "Lineage project" }),
    createTestProject(organizationId, uploader.id, { name: "User project" }),
    createComputeTarget(organizationId, uploader.id, "lane-13749"),
  ]);
  const sourceArtifactId = await withDb(async (db) => {
    const document = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.DOCUMENT,
        name: "ISS-42",
        status: DocumentStatus.Draft,
        projectId: lineageProjectId,
        createdById: uploader.id,
      },
      select: { id: true },
    });
    return document.id;
  });
  const context = { organizationId, userId: uploader.id, computeTargetId };
  await ingestChunk(context, randomUUID(), {
    ...buildSessionChunk({
      externalSessionId: EXTERNAL_SESSION_ID,
      name: FIRST_NAME,
      eventIds: ["evt-0"],
    }),
    attribution: { sourceArtifactId, baseBranch: OLD_DESKTOP_BASE_BRANCH },
  });
  const detail = await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId: EXTERNAL_SESSION_ID,
        },
      },
      select: { artifactId: true },
    })
  );
  return {
    context,
    lineageProjectId,
    userProjectId,
    artifactId: detail.artifactId,
    sourceArtifactId,
  };
}

async function resync(fixture: Fixture): Promise<void> {
  await ingestChunk(fixture.context, randomUUID(), {
    ...buildSessionChunk({
      externalSessionId: EXTERNAL_SESSION_ID,
      name: RESYNCED_NAME,
      eventIds: ["evt-0", "evt-1"],
    }),
    attribution: {
      sourceArtifactId: fixture.sourceArtifactId,
      baseBranch: OLD_DESKTOP_BASE_BRANCH,
    },
    updatedAt: RESYNCED_UPDATED_AT,
  });
}

function readArtifact(artifactId: string) {
  return withDb((db) =>
    db.artifact.findUniqueOrThrow({
      where: { id: artifactId },
      select: { name: true, projectId: true },
    })
  );
}

async function readProjectId(artifactId: string): Promise<string | null> {
  const artifact = await readArtifact(artifactId);
  return artifact.projectId;
}

async function readRetiredColumns(
  artifactId: string
): Promise<{ sourceArtifactId: string | null; baseBranch: string | null }> {
  const [row] = await withDb((db) =>
    db.$queryRaw<
      { sourceArtifactId: string | null; baseBranch: string | null }[]
    >(Prisma.sql`
      SELECT source_artifact_id AS "sourceArtifactId",
             base_branch AS "baseBranch"
      FROM session_detail
      WHERE artifact_id = ${artifactId}::uuid
    `)
  );
  if (!row) {
    throw new Error("session_detail row missing");
  }
  return row;
}
