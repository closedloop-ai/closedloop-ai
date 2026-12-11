import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Harness } from "@repo/api/src/types/agent-component";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  canonicalCopy,
  isSameSession,
} from "@repo/lib/attribution/transcript-copies";
import { Client } from "pg";
import { v7 } from "uuid";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { upsertSessionsBatch } from "@/app/agent-sessions/service/upsert-sessions-batch";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();

const STARTED_AT = "2026-11-01T09:00:00.000Z";
const UPDATED_AT = "2026-11-01T10:00:00.000Z";
const LOCK_WAIT_POLLS = 5000;
const BACKFILL_MIGRATION =
  "20261103180200_iss12817_session_detail_canonical_copy_backfill";

type World = {
  organizationId: string;
  ownerId: string;
  otherOwnerId: string;
  targets: string[];
};

type StoredCopy = {
  artifactId: string;
  ownerId: string | null;
  harness: string;
  externalSessionId: string;
  computeTargetId: string;
  canonicalCopyId: string | null;
};

describe.skipIf(!DATABASE_URL)(
  "ISS-12817 session_detail.canonical_copy_id matches the ISS-12552 copy rule",
  () => {
    let client: Client;

    beforeAll(async () => {
      client = new Client({ connectionString: DATABASE_URL });
      await client.connect();
    });

    afterAll(async () => {
      await client.end();
    });

    afterEach(() => organizations.cleanup());

    it("points a two-machine session at its lowest compute target, even when that machine syncs last", async () => {
      const world = await seedWorld(3);
      const externalId = `iss12817-two-machine-${v7()}`;
      const later = await ingest(world, world.targets[1], externalId);
      const canonical = await ingest(world, world.targets[0], externalId);
      await ingest(world, world.targets[1], externalId);

      const rows = await readParity(world);
      expect(rows.actual).toEqual(rows.expected);
      expect(byId(rows.rows, later).canonicalCopyId).toBe(canonical);
      expect(byId(rows.rows, canonical).canonicalCopyId).toBeNull();
    });

    it("keeps a fork, which has a new external session id, its own logical session", async () => {
      const world = await seedWorld(2);
      const parentId = `iss12817-parent-${v7()}`;
      const parentA = await ingest(world, world.targets[0], parentId);
      const parentB = await ingest(world, world.targets[1], parentId);
      const fork = await ingest(world, world.targets[1], `${parentId}-fork`);

      const rows = await readParity(world);
      expect(rows.actual).toEqual(rows.expected);
      expect(byId(rows.rows, parentB).canonicalCopyId).toBe(parentA);
      expect(byId(rows.rows, fork).canonicalCopyId).toBeNull();
    });

    it("never groups records with no owner, nor records of two owners", async () => {
      const world = await seedWorld(2);
      const externalId = `iss12817-owners-${v7()}`;
      const ownerless = await Promise.all(
        world.targets.map((target) =>
          insertCopy(client, world, target, `${externalId}-none`, null)
        )
      );
      const mine = await insertCopy(
        client,
        world,
        world.targets[0],
        externalId,
        world.ownerId
      );
      const theirs = await insertCopy(
        client,
        world,
        world.targets[1],
        externalId,
        world.otherOwnerId
      );

      const rows = await readParity(world);
      expect(rows.actual).toEqual(rows.expected);
      for (const id of [...ownerless, mine, theirs]) {
        expect(byId(rows.rows, id).canonicalCopyId).toBeNull();
      }
    });

    it("follows an owner change, and clears a copy whose owner is removed", async () => {
      const world = await seedWorld(3);
      const externalId = `iss12817-owner-change-${v7()}`;
      const ids = await ingestOnEveryTarget(world, externalId);
      await setOwner(ids[0], world.otherOwnerId);
      const moved = await readParity(world);
      expect(moved.actual).toEqual(moved.expected);
      expect(byId(moved.rows, ids[2]).canonicalCopyId).toBe(ids[1]);
      expect(byId(moved.rows, ids[0]).canonicalCopyId).toBeNull();

      await setOwner(ids[2], null);
      const cleared = await readParity(world);
      expect(cleared.actual).toEqual(cleared.expected);
      expect(byId(cleared.rows, ids[2]).canonicalCopyId).toBeNull();
    });

    it("names the next canonical copy when the canonical one is deleted", async () => {
      const world = await seedWorld(3);
      const externalId = `iss12817-delete-${v7()}`;
      const ids = await ingestOnEveryTarget(world, externalId);
      await withDb((db) => db.artifact.delete({ where: { id: ids[0] } }));

      const rows = await readParity(world);
      expect(rows.actual).toEqual(rows.expected);
      expect(byId(rows.rows, ids[2]).canonicalCopyId).toBe(ids[1]);
      expect(byId(rows.rows, ids[1]).canonicalCopyId).toBeNull();
    });

    it("follows a compute target change in both the old and the new group", async () => {
      const world = await seedWorld(3);
      const externalId = `iss12817-target-change-${v7()}`;
      const upper = await ingest(world, world.targets[2], externalId);
      const middle = await ingest(world, world.targets[1], externalId);
      await withDb((db) =>
        db.sessionDetail.update({
          where: { artifactId: upper },
          data: { computeTargetId: world.targets[0] },
          select: { artifactId: true },
        })
      );

      const rows = await readParity(world);
      expect(rows.actual).toEqual(rows.expected);
      expect(byId(rows.rows, middle).canonicalCopyId).toBe(upper);
    });

    it("converges when two machines insert copies in concurrent transactions", async () => {
      const world = await seedWorld(2);
      const externalId = `iss12817-concurrent-${v7()}`;
      const [upper, lower] = await Promise.all([
        createSessionArtifact(world, externalId, world.ownerId),
        createSessionArtifact(world, externalId, world.ownerId),
      ]);
      const other = new Client({ connectionString: DATABASE_URL });
      await other.connect();
      try {
        const otherPid = await backendPid(other);
        await client.query("BEGIN");
        await other.query("BEGIN");
        await insertDetail(client, world, upper, world.targets[1], externalId);
        const lowerInsert = insertDetail(
          other,
          world,
          lower,
          world.targets[0],
          externalId
        );
        await settledOrWaiting(lowerInsert, otherPid);
        await client.query("COMMIT");
        await lowerInsert;
        await other.query("COMMIT");

        const rows = await readParity(world);
        expect(rows.actual).toEqual(rows.expected);
        expect(byId(rows.rows, upper).canonicalCopyId).toBe(lower);
      } finally {
        await other.end();
      }
    });

    it("is restored by the shipped migration's backfill", async () => {
      const world = await seedWorld(3);
      const externalId = `iss12817-backfill-${v7()}`;
      const ids = await ingestOnEveryTarget(world, externalId);
      await ingest(world, world.targets[0], `${externalId}-fork`);

      await client.query("BEGIN");
      try {
        await client.query(
          `UPDATE "session_detail" SET "canonical_copy_id" = NULL
            WHERE "organization_id" = $1::uuid`,
          [world.organizationId]
        );
        const cleared = await readCopies(client, world.organizationId);
        expect(cleared.every((row) => row.canonicalCopyId === null)).toBe(true);

        await client.query(shippedMigrationSql(BACKFILL_MIGRATION));

        const rows = await readParityOf(client, world.organizationId);
        expect(rows.actual).toEqual(rows.expected);
        expect(byId(rows.rows, ids[2]).canonicalCopyId).toBe(ids[0]);
      } finally {
        await client.query("ROLLBACK");
      }
    });

    it("indexes only the rows that are copies, for the readers that find a session's copies", async () => {
      const result = await client.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes
          WHERE tablename = 'session_detail'
            AND indexname = 'session_detail_canonical_copy_id_idx'`
      );
      expect(result.rows.map((row) => row.indexdef)).toEqual([
        "CREATE INDEX session_detail_canonical_copy_id_idx ON public.session_detail USING btree (canonical_copy_id) WHERE (canonical_copy_id IS NOT NULL)",
      ]);
    });

    function readParity(world: World): Promise<Parity> {
      return readParityOf(client, world.organizationId);
    }
  }
);

type Parity = {
  rows: StoredCopy[];
  actual: (string | null)[];
  expected: (string | null)[];
};

async function readParityOf(
  client: Client,
  organizationId: string
): Promise<Parity> {
  const rows = await readCopies(client, organizationId);
  return {
    rows,
    actual: rows.map((row) => row.canonicalCopyId),
    expected: expectedCanonicalCopyIds(rows),
  };
}

function expectedCanonicalCopyIds(
  rows: readonly StoredCopy[]
): (string | null)[] {
  return rows.map((row) => {
    if (row.ownerId === null) {
      return null;
    }
    const copies = rows.filter(
      (other) => other.ownerId === row.ownerId && isSameSession(row, other)
    );
    const canonical = canonicalCopy(copies, (copy) => copy.computeTargetId);
    return canonical === undefined || canonical.artifactId === row.artifactId
      ? null
      : canonical.artifactId;
  });
}

async function seedWorld(targetCount: number): Promise<World> {
  const organizationId = await organizations.create();
  const [owner, otherOwner] = await Promise.all([
    createTestUser(organizationId),
    createTestUser(organizationId),
  ]);
  const targets: string[] = [];
  for (let index = 0; index < targetCount; index++) {
    targets.push(
      await createComputeTarget(
        organizationId,
        owner.id,
        `iss12817-machine-${index}-${v7()}`
      )
    );
  }
  targets.sort();
  return {
    organizationId,
    ownerId: owner.id,
    otherOwnerId: otherOwner.id,
    targets,
  };
}

async function ingest(
  world: World,
  computeTargetId: string,
  externalSessionId: string
): Promise<string> {
  const session: SyncedAgentSession = {
    externalSessionId,
    name: `ISS-12817 ${externalSessionId}`,
    status: SESSION_STATUS.INACTIVE,
    harness: Harness.Claude,
    cwd: "/tmp/iss12817",
    startedAt: STARTED_AT,
    updatedAt: UPDATED_AT,
    agents: [],
    events: [],
    tokenUsageByModel: [],
  };
  await upsertSessionsBatch(
    {
      organizationId: world.organizationId,
      userId: world.ownerId,
      computeTargetId,
    },
    {
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      batchId: v7(),
      syncMode: AgentSessionSyncMode.Incremental,
      sessionCount: 1,
      sessions: [session],
    }
  );
  const row = await withDb((db) =>
    db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: { artifactId: true },
    })
  );
  if (!row) {
    throw new Error(`ingest stored no row for ${externalSessionId}`);
  }
  return row.artifactId;
}

async function ingestOnEveryTarget(
  world: World,
  externalSessionId: string
): Promise<string[]> {
  const ids: string[] = [];
  for (const target of world.targets) {
    ids.push(await ingest(world, target, externalSessionId));
  }
  return ids;
}

async function insertCopy(
  client: Client,
  world: World,
  computeTargetId: string,
  externalSessionId: string,
  ownerId: string | null
): Promise<string> {
  const artifactId = await createSessionArtifact(
    world,
    externalSessionId,
    ownerId
  );
  await insertDetail(
    client,
    world,
    artifactId,
    computeTargetId,
    externalSessionId
  );
  return artifactId;
}

async function createSessionArtifact(
  world: World,
  externalSessionId: string,
  ownerId: string | null
): Promise<string> {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: world.organizationId,
        type: ArtifactType.Session,
        name: `iss12817-raw-${externalSessionId}`,
        status: SESSION_STATUS.INACTIVE,
        createdById: ownerId,
      },
      select: { id: true },
    })
  );
  return artifact.id;
}

async function insertDetail(
  client: Client,
  world: World,
  artifactId: string,
  computeTargetId: string,
  externalSessionId: string
): Promise<void> {
  await client.query(
    `INSERT INTO "session_detail" (
       "artifact_id", "organization_id", "compute_target_id",
       "external_session_id", "harness", "session_started_at",
       "session_updated_at", "last_activity_at", "updated_at")
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::timestamp,
             $6::timestamp, $6::timestamp, $6::timestamp)`,
    [
      artifactId,
      world.organizationId,
      computeTargetId,
      externalSessionId,
      Harness.Claude,
      STARTED_AT,
    ]
  );
}

async function backendPid(client: Client): Promise<number> {
  const result = await client.query<{ pid: number }>(
    "SELECT pg_backend_pid() AS pid"
  );
  const pid = result.rows[0]?.pid;
  if (pid === undefined) {
    throw new Error("no backend pid");
  }
  return pid;
}

async function settledOrWaiting(
  statement: Promise<unknown>,
  pid: number
): Promise<void> {
  let settled = false;
  statement.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    }
  );
  for (let poll = 0; !settled && poll < LOCK_WAIT_POLLS; poll++) {
    const waiting = await withDb(
      (db) =>
        db.$queryRaw<{ waiting: boolean }[]>`
        SELECT wait_event_type = 'Lock' AS waiting
          FROM pg_stat_activity WHERE pid = ${pid}
      `
    );
    if (waiting[0]?.waiting) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  if (!settled) {
    throw new Error(`backend ${pid} neither finished nor waited on a lock`);
  }
}

async function setOwner(
  artifactId: string,
  ownerId: string | null
): Promise<void> {
  await withDb((db) =>
    db.artifact.update({
      where: { id: artifactId },
      data: { createdById: ownerId },
    })
  );
}

async function readCopies(
  client: Client,
  organizationId: string
): Promise<StoredCopy[]> {
  const result = await client.query<StoredCopy>(
    `SELECT sd."artifact_id" AS "artifactId",
            a."created_by_id" AS "ownerId",
            sd."harness",
            sd."external_session_id" AS "externalSessionId",
            sd."compute_target_id" AS "computeTargetId",
            sd."canonical_copy_id" AS "canonicalCopyId"
       FROM "session_detail" AS sd
       JOIN "artifacts" AS a ON a."id" = sd."artifact_id"
      WHERE sd."organization_id" = $1::uuid
      ORDER BY sd."artifact_id"`,
    [organizationId]
  );
  return result.rows;
}

function byId(rows: readonly StoredCopy[], artifactId: string): StoredCopy {
  const row = rows.find((candidate) => candidate.artifactId === artifactId);
  if (!row) {
    throw new Error(`no session_detail row ${artifactId}`);
  }
  return row;
}

function shippedMigrationSql(migration: string): string {
  return readFileSync(
    join(
      import.meta.dirname,
      "..",
      "..",
      "..",
      "..",
      "packages",
      "database",
      "prisma",
      "migrations",
      migration,
      "migration.sql"
    ),
    "utf8"
  );
}
