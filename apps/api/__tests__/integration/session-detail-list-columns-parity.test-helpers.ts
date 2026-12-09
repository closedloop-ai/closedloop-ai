import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import type { Client } from "pg";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  type createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  resolveOwnerSortKey,
  resolveRecordUpdatedAt,
} from "@/app/agent-sessions/service/session-display-sort";

export const STARTED_AT = "2026-10-01T09:00:00.000Z";
export const UPDATED_AT = "2026-10-01T10:00:00.000Z";
export const ENDED_AT = "2026-10-01T09:45:00.000Z";

type OrganizationTracker = ReturnType<
  typeof createCommittedTestOrganizationTracker
>;

export type World = {
  organizationId: string;
  ownerId: string;
  otherOwnerId: string;
  computeTargetId: string;
};

export type StoredRow = {
  artifactId: string;
  organizationId: string | null;
  ownerSortKey: string | null;
  recordUpdatedAt: Date | null;
  updatedAt: Date;
  artifactOrganizationId: string;
  artifactUpdatedAt: Date;
  ownerFirstName: string | null;
  ownerLastName: string | null;
  ownerEmail: string | null;
};

export type ListColumns = {
  organizationId: string | null;
  ownerSortKey: string | null;
  recordUpdatedAtMs: number | null;
};

export async function seedWorld(
  organizations: OrganizationTracker
): Promise<World> {
  const organizationId = await organizations.create();
  const [owner, otherOwner] = await Promise.all([
    createTestUser(organizationId, { firstName: "Ann", lastName: "Able" }),
    createTestUser(organizationId, { firstName: "Bob", lastName: "Baker" }),
  ]);
  const computeTargetId = await createComputeTarget(
    organizationId,
    owner.id,
    `iss13034-parity-${randomUUID()}`
  );
  return {
    organizationId,
    ownerId: owner.id,
    otherOwnerId: otherOwner.id,
    computeTargetId,
  };
}

export async function createSessionArtifact(
  world: World,
  assigneeId: string,
  status: string = SESSION_STATUS.INACTIVE
): Promise<string> {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: world.organizationId,
        type: ArtifactType.Session,
        name: `iss13034-parity-raw-${randomUUID()}`,
        status,
        assigneeId,
      },
      select: { id: true },
    })
  );
  return artifact.id;
}

export async function insertDetailWithoutOrganization(
  client: Client,
  world: World,
  artifactId: string
): Promise<void> {
  await client.query(
    `INSERT INTO "session_detail" (
       "artifact_id", "compute_target_id", "external_session_id",
       "session_started_at", "session_updated_at", "last_activity_at",
       "session_ended_at", "updated_at")
     VALUES ($1::uuid, $2::uuid, $3, $4::timestamp, $4::timestamp,
             $4::timestamp, $5::timestamp, $6::timestamp)`,
    [
      artifactId,
      world.computeTargetId,
      `iss13034-parity-raw-${artifactId}`,
      STARTED_AT,
      ENDED_AT,
      UPDATED_AT,
    ]
  );
}

async function readRows(client: Client, ids: string[]): Promise<StoredRow[]> {
  const result = await client.query<StoredRow>(
    `SELECT sd."artifact_id" AS "artifactId",
            sd."organization_id" AS "organizationId",
            sd."owner_sort_key" AS "ownerSortKey",
            sd."record_updated_at" AT TIME ZONE 'UTC' AS "recordUpdatedAt",
            sd."updated_at" AT TIME ZONE 'UTC' AS "updatedAt",
            a."organization_id" AS "artifactOrganizationId",
            a."updated_at" AT TIME ZONE 'UTC' AS "artifactUpdatedAt",
            u."first_name" AS "ownerFirstName",
            u."last_name" AS "ownerLastName",
            u."email" AS "ownerEmail"
       FROM "session_detail" AS sd
       JOIN "artifacts" AS a ON a."id" = sd."artifact_id"
       LEFT JOIN "users" AS u ON u."id" = a."assignee_id"
      WHERE sd."artifact_id" = ANY($1::uuid[])
      ORDER BY array_position($1::uuid[], sd."artifact_id")`,
    [ids]
  );
  return result.rows;
}

function storedColumns(row: StoredRow): ListColumns {
  return {
    organizationId: row.organizationId,
    ownerSortKey: row.ownerSortKey,
    recordUpdatedAtMs: row.recordUpdatedAt?.getTime() ?? null,
  };
}

function derivedColumns(row: StoredRow): ListColumns {
  const assignee =
    row.ownerEmail === null
      ? null
      : {
          firstName: row.ownerFirstName,
          lastName: row.ownerLastName,
          email: row.ownerEmail,
        };
  return {
    organizationId: row.artifactOrganizationId,
    ownerSortKey: resolveOwnerSortKey({ artifact: { assignee } }),
    recordUpdatedAtMs:
      resolveRecordUpdatedAt({
        updatedAt: row.updatedAt,
        artifact: { updatedAt: row.artifactUpdatedAt },
      })?.getTime() ?? null,
  };
}

type Parity = { ids: string[]; distinct: boolean; columns: ListColumns[] };

export async function readParity(
  client: Client,
  ids: string[]
): Promise<{ actual: Parity; expected: Parity }> {
  const rows = await readRows(client, ids);
  const derived = rows.map(derivedColumns);
  return {
    actual: {
      ids: rows.map((row) => row.artifactId),
      distinct: !isDeepStrictEqual(derived[0], derived[1]),
      columns: rows.map(storedColumns),
    },
    expected: { ids, distinct: true, columns: derived },
  };
}
