import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Client } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

const MIGRATION_SQL = readFileSync(
  join(
    import.meta.dirname,
    "..",
    "..",
    "prisma",
    "migrations",
    "20260817120000_iss5981_backfill_waiting_session_status",
    "migration.sql"
  ),
  "utf8"
);

const DATABASE_URL = process.env.DATABASE_URL;

const ORG_ID = "019f5981-0000-7000-8000-000000000001";
const USER_ID = "019f5981-0000-7000-8000-000000000002";
const TARGET_ID = "019f5981-0000-7000-8000-000000000003";

const ANCHORLESS_ID = "019f5981-0000-7000-8000-000000000010";
const NO_ACTIVITY_ID = "019f5981-0000-7000-8000-000000000011";
const ANCHORED_ID = "019f5981-0000-7000-8000-000000000012";
const ENDED_ID = "019f5981-0000-7000-8000-000000000013";
const CONTROL_ACTIVE_ID = "019f5981-0000-7000-8000-000000000014";
const BRANCH_ARTIFACT_ID = "019f5981-0000-7000-8000-000000000015";
const BYSTANDER_ID = "019f5981-0000-7000-8000-000000000016";
const ENDED_ERROR_ID = "019f5981-0000-7000-8000-000000000017";
const ENDED_CLEAN_ID = "019f5981-0000-7000-8000-000000000018";

const STARTED_AT = "2026-06-01 00:00:00";
const ACTIVITY_AT = "2026-06-02 00:00:00";
const EXISTING_ANCHOR_AT = "2026-06-01 06:00:00";
const ENDED_AT = "2026-06-03 00:00:00";

type StatusRow = {
  id: string;
  status: string;
  awaitingInputSince: string | null;
  updatedAt: string;
};

describe.skipIf(!DATABASE_URL)(
  "ISS-5981 stored-`waiting` backfill migration",
  () => {
    let client: Client;

    beforeAll(async () => {
      client = new Client({ connectionString: DATABASE_URL });
      await client.connect();
    });

    afterAll(async () => {
      await client.end();
    });

    beforeEach(async () => {
      await client.query("BEGIN");
      await seedFixture(client);
    });

    afterEach(async () => {
      await client.query("ROLLBACK");
    });

    it("retains the spelling on EXACTLY the rows whose awaiting-input bit it cannot preserve any other way", async () => {
      await client.query(MIGRATION_SQL);

      expect(await readStoredWaitingSessionIds(client)).toEqual([
        ANCHORLESS_ID,
        NO_ACTIVITY_ID,
      ]);
    });

    it.each([
      ["with a cloud activity clock", ANCHORLESS_ID],
      ["with no activity clock at all", NO_ACTIVITY_ID],
    ])(
      "keeps the waiting bit on an anchorless live row %s without inventing when it started",
      async (_label, artifactId) => {
        await client.query(MIGRATION_SQL);

        const row = await readRow(client, artifactId);
        expect(row.status).toBe("waiting");
        expect(row.awaitingInputSince).toBeNull();
      }
    );

    it("collapses a live row whose anchor already carries the bit, and preserves the moment it first asked", async () => {
      await client.query(MIGRATION_SQL);

      const row = await readRow(client, ANCHORED_ID);
      expect(row.status).toBe(SESSION_STATUS.ACTIVE);
      expect(row.awaitingInputSince).toBe(EXISTING_ANCHOR_AT);
    });

    it("leaves a live unanchored session that never stored the spelling exactly as it found it", async () => {
      const before = await readRow(client, BYSTANDER_ID);

      await client.query(MIGRATION_SQL);

      expect(await readRow(client, BYSTANDER_ID)).toEqual(before);
    });

    it("leaves an already-ended row unanchored rather than claiming it is blocked on a human", async () => {
      await client.query(MIGRATION_SQL);

      expect((await readRow(client, ENDED_ID)).awaitingInputSince).toBeNull();
    });

    it.each([
      ["an unrecovered error", ENDED_ERROR_ID, SESSION_STATUS.ERROR],
      ["a clean finish", ENDED_CLEAN_ID, SESSION_STATUS.INACTIVE],
      ["no recorded verdict at all", ENDED_ID, SESSION_STATUS.INACTIVE],
    ])(
      "lands an ended row on the terminal value its own evidence supports — %s",
      async (_label, artifactId, expected) => {
        await client.query(MIGRATION_SQL);

        expect((await readRow(client, artifactId)).status).toBe(expected);
      }
    );

    it("never leaves an ended row claiming to be running", async () => {
      await client.query(MIGRATION_SQL);

      for (const artifactId of [ENDED_ID, ENDED_ERROR_ID, ENDED_CLEAN_ID]) {
        expect((await readRow(client, artifactId)).status).not.toBe(
          SESSION_STATUS.ACTIVE
        );
      }
    });

    it("touches no row outside the population", async () => {
      const before = await readRow(client, CONTROL_ACTIVE_ID);

      await client.query(MIGRATION_SQL);

      expect(await readRow(client, CONTROL_ACTIVE_ID)).toEqual(before);
    });

    it("leaves another artifact subtype carrying the same free-form word alone", async () => {
      await client.query(MIGRATION_SQL);

      const branch = await readArtifactStatus(client, BRANCH_ARTIFACT_ID);
      expect(branch).toBe("waiting");
    });

    it("does not float a row it DID rewrite to the top of the recently-updated views", async () => {
      const before = await readRow(client, ANCHORED_ID);

      await client.query(MIGRATION_SQL);

      const after = await readRow(client, ANCHORED_ID);
      expect(after.status).not.toBe(before.status);
      expect(after.updatedAt).toEqual(before.updatedAt);
    });

    it("is re-runnable: a second application changes nothing the first produced", async () => {
      await client.query(MIGRATION_SQL);
      const afterFirst = await readAllRows(client);

      await client.query(MIGRATION_SQL);

      expect(await readAllRows(client)).toEqual(afterFirst);
    });
  }
);

const SESSION_IDS = [
  ANCHORLESS_ID,
  NO_ACTIVITY_ID,
  ANCHORED_ID,
  ENDED_ID,
  CONTROL_ACTIVE_ID,
  BYSTANDER_ID,
  ENDED_ERROR_ID,
  ENDED_CLEAN_ID,
];

async function readStoredWaitingSessionIds(client: Client): Promise<string[]> {
  const result = await client.query<{ id: string }>(
    `SELECT "id" FROM "artifacts"
      WHERE "type" = 'SESSION' AND "status" = $1 AND "id" = ANY($2::uuid[])
      ORDER BY "id"`,
    ["waiting", [...SESSION_IDS]]
  );
  return result.rows.map((row) => row.id);
}

async function readArtifactStatus(
  client: Client,
  artifactId: string
): Promise<string> {
  const result = await client.query<{ status: string }>(
    `SELECT "status" FROM "artifacts" WHERE "id" = $1`,
    [artifactId]
  );
  return result.rows[0].status;
}

async function readRow(client: Client, artifactId: string): Promise<StatusRow> {
  const [row] = await readRows(client, [artifactId]);
  return row;
}

function readAllRows(client: Client): Promise<StatusRow[]> {
  return readRows(client, SESSION_IDS);
}

async function readRows(
  client: Client,
  artifactIds: readonly string[]
): Promise<StatusRow[]> {
  const result = await client.query<{
    id: string;
    status: string;
    awaiting_input_since: string | null;
    updated_at: string;
  }>(
    `SELECT a."id", a."status", sd."awaiting_input_since"::text AS awaiting_input_since,
            a."updated_at"::text AS updated_at
       FROM "artifacts" AS a
       JOIN "session_detail" AS sd ON sd."artifact_id" = a."id"
      WHERE a."id" = ANY($1::uuid[])
      ORDER BY a."id"`,
    [[...artifactIds]]
  );
  return result.rows.map((row) => ({
    id: row.id,
    status: row.status,
    awaitingInputSince: row.awaiting_input_since,
    updatedAt: row.updated_at,
  }));
}

async function seedFixture(client: Client): Promise<void> {
  await client.query(
    `ALTER TABLE "session_detail" ALTER COLUMN "last_activity_at" DROP NOT NULL`
  );
  await client.query(`ALTER TABLE "session_detail" ADD COLUMN "user_id" uuid`);
  await client.query(
    `INSERT INTO "organizations" ("id", "clerk_id", "name", "slug", "updated_at")
     VALUES ($1, $2, 'ISS-5981 Org', $3, now())`,
    [ORG_ID, `org_${ORG_ID}`, `iss5981-${ORG_ID}`]
  );
  await client.query(
    `INSERT INTO "users" ("id", "clerk_id", "organization_id", "email", "updated_at")
     VALUES ($1, $2, $3, 'iss5981@example.test', now())`,
    [USER_ID, `user_${USER_ID}`, ORG_ID]
  );
  await client.query(
    `INSERT INTO "compute_targets"
       ("id", "organization_id", "user_id", "machine_name", "platform", "updated_at")
     VALUES ($1, $2, $3, 'iss5981-machine', 'darwin', now())`,
    [TARGET_ID, ORG_ID, USER_ID]
  );
  await client.query(
    `INSERT INTO "artifacts" ("id", "organization_id", "type", "name", "status", "updated_at")
     VALUES
       ($1, $8, 'SESSION', 'anchorless',  $6, $10),
       ($2, $8, 'SESSION', 'no-activity', $6, $10),
       ($3, $8, 'SESSION', 'anchored',    $6, $10),
       ($4, $8, 'SESSION', 'ended',       $6, $10),
       ($5, $8, 'SESSION', 'control',     $7, $10),
       ($11, $8, 'SESSION', 'bystander',  $7, $10),
       ($12, $8, 'SESSION', 'ended-error', $6, $10),
       ($13, $8, 'SESSION', 'ended-clean', $6, $10),
       ($9, $8, 'BRANCH',  'branch',      $6, $10)`,
    [
      ANCHORLESS_ID,
      NO_ACTIVITY_ID,
      ANCHORED_ID,
      ENDED_ID,
      CONTROL_ACTIVE_ID,
      "waiting",
      SESSION_STATUS.ACTIVE,
      ORG_ID,
      BRANCH_ARTIFACT_ID,
      STARTED_AT,
      BYSTANDER_ID,
      ENDED_ERROR_ID,
      ENDED_CLEAN_ID,
    ]
  );
  await client.query(
    `INSERT INTO "session_detail"
       ("artifact_id", "compute_target_id", "external_session_id", "user_id",
        "session_started_at", "session_updated_at", "last_activity_at",
        "awaiting_input_since", "session_ended_at", "ends_with_error", "updated_at")
     VALUES
       ($1, $11, 'ext-anchorless',   $12, $6, $6, $7,   NULL, NULL, NULL,  now()),
       ($2, $11, 'ext-no-activity',  $12, $6, $6, NULL, NULL, NULL, NULL,  now()),
       ($3, $11, 'ext-anchored',     $12, $6, $6, $7,   $8,   NULL, NULL,  now()),
       ($4, $11, 'ext-ended',        $12, $6, $6, $7,   NULL, $9,   NULL,  now()),
       ($5, $11, 'ext-control',      $12, $6, $6, $7,   $10,  NULL, NULL,  now()),
       ($13, $11, 'ext-bystander',   $12, $6, $6, $7,   NULL, NULL, NULL,  now()),
       ($14, $11, 'ext-ended-error', $12, $6, $6, $7,   NULL, $9,   TRUE,  now()),
       ($15, $11, 'ext-ended-clean', $12, $6, $6, $7,   NULL, $9,   FALSE, now())`,
    [
      ANCHORLESS_ID,
      NO_ACTIVITY_ID,
      ANCHORED_ID,
      ENDED_ID,
      CONTROL_ACTIVE_ID,
      STARTED_AT,
      ACTIVITY_AT,
      EXISTING_ANCHOR_AT,
      ENDED_AT,
      EXISTING_ANCHOR_AT,
      TARGET_ID,
      USER_ID,
      BYSTANDER_ID,
      ENDED_ERROR_ID,
      ENDED_CLEAN_ID,
    ]
  );
}
