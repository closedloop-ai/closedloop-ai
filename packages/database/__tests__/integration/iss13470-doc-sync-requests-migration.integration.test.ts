import { readFileSync } from "node:fs";
import { join } from "node:path";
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

const COMMENT_LINE_RE = /^\s*--.*$/gm;

function migrationStatements(directory: string): string[] {
  return readFileSync(
    join(
      import.meta.dirname,
      "..",
      "..",
      "prisma",
      "migrations",
      directory,
      "migration.sql"
    ),
    "utf8"
  )
    .replace(COMMENT_LINE_RE, "")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

const MIGRATION_STATEMENTS = migrationStatements(
  "20261030183000_iss13470_doc_sync_requests"
);
const OLD_QUEUE_STATEMENTS = migrationStatements(
  "20261014212709_document_unified_comments"
).filter((statement) => statement.includes('"comment_reanchor_requests"'));

const DATABASE_URL = process.env.DATABASE_URL;

const ORG_ID = "019f3470-0000-7000-8000-000000000001";
const ARTIFACT_IDS = [
  "019f3470-0000-7000-8000-000000000002",
  "019f3470-0000-7000-8000-000000000003",
  "019f3470-0000-7000-8000-000000000006",
] as const;
const REQUEST_IDS = [
  "019f3470-0000-7000-8000-000000000004",
  "019f3470-0000-7000-8000-000000000005",
] as const;
const CHECK_VIOLATION = "23514";
const UNDEFINED_TABLE = "42P01";

const OLD_ROWS = [
  {
    id: REQUEST_IDS[0],
    artifactId: ARTIFACT_IDS[0],
    mode: "FULL",
    attempts: 3,
    nextAttemptAt: new Date("2026-10-30T12:08:00.000Z"),
    claimedAt: null,
    claimGeneration: 4,
    lastErrorCode: "unreachable",
  },
  {
    id: REQUEST_IDS[1],
    artifactId: ARTIFACT_IDS[1],
    mode: "MISSING",
    attempts: 1,
    nextAttemptAt: new Date("2026-10-30T12:02:00.000Z"),
    claimedAt: new Date("2026-10-30T12:01:00.000Z"),
    claimGeneration: 1,
    lastErrorCode: null,
  },
] as const;

describe.skipIf(!DATABASE_URL)("ISS-13470 doc_sync_requests migration", () => {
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
    await client.query('DROP TABLE "doc_sync_requests"');
    await client.query('DROP TYPE "DocSyncRequestKind"');
    for (const statement of OLD_QUEUE_STATEMENTS) {
      await client.query(statement);
    }
    await seedFixture(client);
    for (const statement of MIGRATION_STATEMENTS) {
      await client.query(statement);
    }
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
  });

  it("moves every pending comment-mark request across with its state, and drops the old queue (AC-002)", async () => {
    const { rows } = await client.query(
      `SELECT "id", "organization_id" AS "organizationId", "kind",
           "subject_key" AS "subjectKey", "artifact_id" AS "artifactId",
           "marks_mode" AS "mode", "remove_closed_marks" AS "removeClosedMarks",
           "attempts", "next_attempt_at" AT TIME ZONE 'UTC' AS "nextAttemptAt",
           "claimed_at" AT TIME ZONE 'UTC' AS "claimedAt",
           "claim_generation" AS "claimGeneration",
           "last_error_code" AS "lastErrorCode"
         FROM "doc_sync_requests"
         ORDER BY "id"`
    );

    expect(rows).toEqual(
      OLD_ROWS.map((row) => ({
        ...row,
        organizationId: ORG_ID,
        kind: "COMMENT_MARKS",
        subjectKey: row.artifactId,
        removeClosedMarks: false,
      }))
    );
    await client.query("SAVEPOINT old_queue");
    await expect(
      client.query('SELECT 1 FROM "comment_reanchor_requests"')
    ).rejects.toMatchObject({ code: UNDEFINED_TABLE });
    await client.query("ROLLBACK TO SAVEPOINT old_queue");
  });

  it.each([
    [
      "a COMMENT_MARKS request with no mode",
      `('COMMENT_MARKS', '{artifact}', '{artifact}', NULL, NULL, NULL)`,
    ],
    [
      "a COMMENT_MARKS request keyed by another subject",
      `('COMMENT_MARKS', 'not-the-artifact', '{artifact}', NULL, NULL, 'FULL')`,
    ],
    [
      "a PUBLISH_LATEST request with a mode",
      `('PUBLISH_LATEST', '{artifact}', '{artifact}', NULL, NULL, 'FULL')`,
    ],
    [
      "a DELETE_DOCUMENT request keyed by anything but organization and slug",
      `('DELETE_DOCUMENT', 'PRD-1', NULL, 'PRD-1', NULL, NULL)`,
    ],
    [
      "a DELETE_DOCUMENT request naming an artifact",
      `('DELETE_DOCUMENT', '{org}:PRD-1', '{artifact}', 'PRD-1', NULL, NULL)`,
    ],
    [
      "a REVOKE request with no target",
      `('REVOKE', 'user:u1', NULL, NULL, NULL, NULL)`,
    ],
  ])("refuses %s", async (_label, values) => {
    await client.query("SAVEPOINT refused");
    await expect(insertRequest(client, values)).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
    await client.query("ROLLBACK TO SAVEPOINT refused");
  });

  it.each([
    [
      "a PUBLISH_LATEST request",
      `('PUBLISH_LATEST', '{artifact}', '{artifact}', NULL, NULL, NULL)`,
    ],
    [
      "a DELETE_DOCUMENT request",
      `('DELETE_DOCUMENT', '{org}:PRD-1', NULL, 'PRD-1', NULL, NULL)`,
    ],
    [
      "a REVOKE request",
      `('REVOKE', 'user:u1', NULL, NULL, '{"userId":"u1"}'::jsonb, NULL)`,
    ],
  ])("accepts %s", async (_label, values) => {
    await insertRequest(client, values);
  });

  it("deletes a document's requests with the document, and only its own", async () => {
    await client.query('DELETE FROM "artifacts" WHERE "id" = $1', [
      ARTIFACT_IDS[0],
    ]);

    const { rows } = await client.query<{
      kind: string;
      artifactId: string | null;
    }>(
      `SELECT "kind", "artifact_id" AS "artifactId" FROM "doc_sync_requests" ORDER BY "kind"`
    );
    expect(rows).toEqual([
      { kind: "COMMENT_MARKS", artifactId: ARTIFACT_IDS[1] },
      { kind: "DELETE_DOCUMENT", artifactId: null },
    ]);
  });
});

async function insertRequest(client: Client, values: string): Promise<void> {
  const row = values
    .replaceAll("{org}", ORG_ID)
    .replaceAll("{artifact}", ARTIFACT_IDS[2]);
  await client.query(
    `INSERT INTO "doc_sync_requests"
       ("id", "organization_id", "kind", "subject_key", "artifact_id", "slug",
        "revoke_target", "marks_mode", "updated_at")
     SELECT gen_random_uuid(), $1::uuid, v.kind::"DocSyncRequestKind", v.subject_key,
       v.artifact_id::uuid, v.slug, v.revoke_target::jsonb,
       v.marks_mode::"CommentReanchorMode", now()
     FROM (VALUES ${row}) AS v(kind, subject_key, artifact_id, slug, revoke_target, marks_mode)`,
    [ORG_ID]
  );
}

async function seedFixture(client: Client): Promise<void> {
  await client.query(
    `INSERT INTO "organizations" ("id", "clerk_id", "name", "slug", "updated_at")
     VALUES ($1, $2, 'ISS-13470 Org', $3, now())`,
    [ORG_ID, `org_${ORG_ID}`, `iss13470-${ORG_ID}`]
  );
  for (const [index, artifactId] of ARTIFACT_IDS.entries()) {
    await client.query(
      `INSERT INTO "artifacts" ("id", "organization_id", "type", "name", "slug", "status", "updated_at")
       VALUES ($1, $2, 'DOCUMENT', $3, $3, 'DRAFT', now())`,
      [artifactId, ORG_ID, `ISS13470-${index}`]
    );
  }
  for (const row of OLD_ROWS) {
    await client.query(
      `INSERT INTO "comment_reanchor_requests"
         ("id", "organization_id", "artifact_id", "mode", "attempts",
          "next_attempt_at", "claimed_at", "claim_generation", "last_error_code",
          "updated_at")
       VALUES ($1, $2, $3, $4, $5, $6::timestamptz AT TIME ZONE 'UTC',
         $7::timestamptz AT TIME ZONE 'UTC', $8, $9, now())`,
      [
        row.id,
        ORG_ID,
        row.artifactId,
        row.mode,
        row.attempts,
        row.nextAttemptAt.toISOString(),
        row.claimedAt?.toISOString() ?? null,
        row.claimGeneration,
        row.lastErrorCode,
      ]
    );
  }
}
