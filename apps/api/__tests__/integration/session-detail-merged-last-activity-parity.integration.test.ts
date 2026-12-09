import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Harness } from "@repo/api/src/types/agent-component";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { Client } from "pg";
import { v7 } from "uuid";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();

const STARTED_AT = "2026-11-01T09:00:00.000Z";
const EARLY = "2026-11-01T10:00:00.000Z";
const MIDDLE = "2026-11-02T10:00:00.000Z";
const LATE = "2026-11-03T10:00:00.000Z";
const LATEST = "2026-11-04T10:00:00.000Z";
const LOCK_WAIT_POLLS = 5000;
const ISO_UTC_FORMAT = 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';
const BACKFILL_MIGRATION =
  "20261103180600_iss12817_session_detail_merged_last_activity_backfill";

type World = {
  organizationId: string;
  ownerId: string;
  targets: string[];
};

type StoredRow = {
  artifactId: string;
  canonicalCopyId: string | null;
  lastActivityAt: string;
  mergedLastActivityAt: string | null;
};

describe.skipIf(!DATABASE_URL)(
  "ISS-12817 session_detail.merged_last_activity_at is the latest activity across a session's copies",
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

    it("gives the canonical copy the non-canonical copy's later activity on insert", async () => {
      const world = await seedWorld(2);
      const [canonical, copy] = await seedCopies(world, [EARLY, LATE]);

      const rows = await readParity(world);
      expect(rows.actual).toEqual(rows.expected);
      expect(mergedOf(rows.rows, canonical)).toBe(LATE);
      expect(mergedOf(rows.rows, copy)).toBeNull();
    });

    it("follows an update of either copy, up and down", async () => {
      const world = await seedWorld(3);
      const [canonical, , upper] = await seedCopies(world, [
        EARLY,
        MIDDLE,
        LATE,
      ]);

      await setLastActivity(client, upper, LATEST);
      const raisedCopy = await readParity(world);
      expect(raisedCopy.actual).toEqual(raisedCopy.expected);
      expect(mergedOf(raisedCopy.rows, canonical)).toBe(LATEST);

      await setLastActivity(client, upper, EARLY);
      const loweredCopy = await readParity(world);
      expect(loweredCopy.actual).toEqual(loweredCopy.expected);
      expect(mergedOf(loweredCopy.rows, canonical)).toBe(MIDDLE);

      await setLastActivity(client, canonical, LATEST);
      const raisedCanonical = await readParity(world);
      expect(raisedCanonical.actual).toEqual(raisedCanonical.expected);
      expect(mergedOf(raisedCanonical.rows, canonical)).toBe(LATEST);

      await setLastActivity(client, canonical, EARLY);
      const loweredCanonical = await readParity(world);
      expect(loweredCanonical.actual).toEqual(loweredCanonical.expected);
      expect(mergedOf(loweredCanonical.rows, canonical)).toBe(MIDDLE);
    });

    it("drops the deleted copy's activity, and clears the value when one copy is left", async () => {
      const world = await seedWorld(3);
      const [canonical, middle, upper] = await seedCopies(world, [
        EARLY,
        MIDDLE,
        LATE,
      ]);

      await deleteSession(upper);
      const two = await readParity(world);
      expect(two.actual).toEqual(two.expected);
      expect(mergedOf(two.rows, canonical)).toBe(MIDDLE);

      await deleteSession(middle);
      const one = await readParity(world);
      expect(one.actual).toEqual(one.expected);
      expect(mergedOf(one.rows, canonical)).toBeNull();
    });

    it("moves the value to the next canonical copy when the canonical one is deleted", async () => {
      const world = await seedWorld(3);
      const [canonical, middle, upper] = await seedCopies(world, [
        LATEST,
        EARLY,
        MIDDLE,
      ]);

      await deleteSession(canonical);

      const rows = await readParity(world);
      expect(rows.actual).toEqual(rows.expected);
      expect(mergedOf(rows.rows, middle)).toBe(MIDDLE);
      expect(mergedOf(rows.rows, upper)).toBeNull();
    });

    it("clears the value of a copy that loses its owner", async () => {
      const world = await seedWorld(2);
      const [canonical] = await seedCopies(world, [EARLY, LATE]);
      expect(mergedOf((await readParity(world)).rows, canonical)).toBe(LATE);

      await withDb((db) =>
        db.artifact.update({
          where: { id: canonical },
          data: { createdById: null },
        })
      );

      const rows = await readParity(world);
      expect(rows.actual).toEqual(rows.expected);
      expect(mergedOf(rows.rows, canonical)).toBeNull();
    });

    it("converges when both copies' last activity changes in concurrent transactions", async () => {
      const world = await seedWorld(2);
      const [canonical, copy] = await seedCopies(world, [EARLY, EARLY]);
      const other = new Client({ connectionString: DATABASE_URL });
      await other.connect();
      try {
        const otherPid = await backendPid(other);
        await client.query("BEGIN");
        await other.query("BEGIN");
        await setLastActivity(client, canonical, LATEST);
        const copyUpdate = setLastActivity(other, copy, LATE);
        await settledOrWaiting(copyUpdate, otherPid);
        await client.query("COMMIT");
        await copyUpdate;
        await other.query("COMMIT");

        const rows = await readParity(world);
        expect(rows.actual).toEqual(rows.expected);
        expect(mergedOf(rows.rows, canonical)).toBe(LATEST);
      } finally {
        await other.end();
      }
    });

    it("is restored by the shipped migration's backfill", async () => {
      const world = await seedWorld(3);
      const [canonical] = await seedCopies(world, [EARLY, LATE, MIDDLE]);

      await client.query("BEGIN");
      try {
        await client.query(
          `UPDATE "session_detail" SET "merged_last_activity_at" = NULL
            WHERE "organization_id" = $1::uuid`,
          [world.organizationId]
        );
        await client.query(shippedMigrationSql(BACKFILL_MIGRATION));

        const rows = await readParityOf(client, world.organizationId);
        expect(rows.actual).toEqual(rows.expected);
        expect(mergedOf(rows.rows, canonical)).toBe(LATE);
      } finally {
        await client.query("ROLLBACK");
      }
    });

    function readParity(world: World): Promise<Parity> {
      return readParityOf(client, world.organizationId);
    }
  }
);

type Parity = {
  rows: StoredRow[];
  actual: (string | null)[];
  expected: (string | null)[];
};

async function readParityOf(
  client: Client,
  organizationId: string
): Promise<Parity> {
  const result = await client.query<StoredRow>(
    `SELECT "artifact_id" AS "artifactId",
            "canonical_copy_id" AS "canonicalCopyId",
            to_char("last_activity_at", $2) AS "lastActivityAt",
            to_char("merged_last_activity_at", $2) AS "mergedLastActivityAt"
       FROM "session_detail"
      WHERE "organization_id" = $1::uuid
      ORDER BY "artifact_id"`,
    [organizationId, ISO_UTC_FORMAT]
  );
  const rows = result.rows;
  return {
    rows,
    actual: rows.map((row) => row.mergedLastActivityAt),
    expected: rows.map((row) => expectedMerged(rows, row)),
  };
}

function expectedMerged(
  rows: readonly StoredRow[],
  row: StoredRow
): string | null {
  if (row.canonicalCopyId !== null) {
    return null;
  }
  const group = rows.filter(
    (other) =>
      other.artifactId === row.artifactId ||
      other.canonicalCopyId === row.artifactId
  );
  if (group.length < 2) {
    return null;
  }
  return (
    group
      .map((other) => other.lastActivityAt)
      .sort()
      .at(-1) ?? null
  );
}

function mergedOf(rows: readonly StoredRow[], artifactId: string) {
  const row = rows.find((candidate) => candidate.artifactId === artifactId);
  if (!row) {
    throw new Error(`no session_detail row ${artifactId}`);
  }
  return row.mergedLastActivityAt;
}

async function seedWorld(targetCount: number): Promise<World> {
  const organizationId = await organizations.create();
  const owner = await createTestUser(organizationId);
  const targets: string[] = [];
  for (let index = 0; index < targetCount; index++) {
    targets.push(
      await createComputeTarget(
        organizationId,
        owner.id,
        `iss12817-merged-${index}-${v7()}`
      )
    );
  }
  targets.sort();
  return { organizationId, ownerId: owner.id, targets };
}

async function seedCopies(
  world: World,
  activity: readonly string[]
): Promise<string[]> {
  const externalSessionId = `iss12817-merged-${v7()}`;
  const ids: string[] = [];
  for (const [index, lastActivityAt] of activity.entries()) {
    const target = world.targets[index];
    if (target === undefined) {
      throw new Error(`no compute target ${index}`);
    }
    ids.push(
      await insertCopy(world, target, externalSessionId, lastActivityAt)
    );
  }
  return ids;
}

async function insertCopy(
  world: World,
  computeTargetId: string,
  externalSessionId: string,
  lastActivityAt: string
): Promise<string> {
  return await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId: world.organizationId,
        type: ArtifactType.Session,
        name: `iss12817-merged-${externalSessionId}`,
        status: SESSION_STATUS.INACTIVE,
        createdById: world.ownerId,
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId: world.organizationId,
        artifactId: artifact.id,
        computeTargetId,
        externalSessionId,
        harness: Harness.Claude,
        sessionStartedAt: new Date(STARTED_AT),
        sessionUpdatedAt: new Date(STARTED_AT),
        lastActivityAt: new Date(lastActivityAt),
      },
      select: { artifactId: true },
    });
    return artifact.id;
  });
}

async function setLastActivity(
  client: Client,
  artifactId: string,
  lastActivityAt: string
): Promise<void> {
  await client.query(
    `UPDATE "session_detail" SET "last_activity_at" = $2::timestamp
      WHERE "artifact_id" = $1::uuid`,
    [artifactId, lastActivityAt]
  );
}

async function deleteSession(artifactId: string): Promise<void> {
  await withDb((db) => db.artifact.delete({ where: { id: artifactId } }));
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
