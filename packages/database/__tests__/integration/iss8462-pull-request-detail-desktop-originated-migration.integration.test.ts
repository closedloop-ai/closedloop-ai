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
const TRANSACTION_CONTROL_RE = /^(BEGIN|COMMIT)$/i;

function migrationSql(directory: string): string {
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
  );
}

function migrationStatements(sql: string): string[] {
  return sql
    .replace(COMMENT_LINE_RE, "")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

const MIGRATION_DIR =
  "20260828140000_iss8462_pull_request_detail_desktop_originated";
const MIGRATION_STATEMENTS = migrationStatements(migrationSql(MIGRATION_DIR));
const MIGRATION_BODY_STATEMENTS = MIGRATION_STATEMENTS.filter(
  (statement) => !TRANSACTION_CONTROL_RE.test(statement)
);

const DATABASE_URL = process.env.DATABASE_URL;

const ORG_ID = "019f8462-0000-7000-8000-000000000001";
const BRANCH_ARTIFACT_ID = "019f8462-0000-7000-8000-000000000002";
const PROBE_SCHEMA = "iss8462_migration_probe";
const CONTENDED_LOCK_TIMEOUT = "300ms";
const LOCK_NOT_AVAILABLE = "55P03";

const DESKTOP_SYNC_ROW = { number: 1, mechanism: "desktop_sync" };
const RECONCILED_ROW = { number: 2, mechanism: "graphql" };
const WEBHOOK_ROW = { number: 3, mechanism: "webhook" };
const NULL_MECHANISM_ROW = { number: 4, mechanism: null };

describe.skipIf(!DATABASE_URL)(
  "ISS-8462 desktop-origin marker migration",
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
      await client.query(
        'ALTER TABLE "pull_request_detail" DROP COLUMN "desktop_originated"'
      );
      await seedFixture(client);
    });

    afterEach(async () => {
      await client.query("ROLLBACK");
    });

    it("adds the column closed, so a row nobody classified is not treated as desktop-originated", async () => {
      await applyStatements(client, MIGRATION_BODY_STATEMENTS.slice(0, 1));

      expect(await readOriginated(client, DESKTOP_SYNC_ROW.number)).toBe(false);
      expect(await readOriginated(client, WEBHOOK_ROW.number)).toBe(false);
    });

    it("marks exactly the rows the selector arm used to admit", async () => {
      await applyStatements(client, MIGRATION_BODY_STATEMENTS);

      expect(await readOriginated(client, DESKTOP_SYNC_ROW.number)).toBe(true);
    });

    it.each([
      ["a row a completed reconcile already froze (ISS-8463)", RECONCILED_ROW],
      ["a webhook-produced row", WEBHOOK_ROW],
      ["a legacy row with no recorded mechanism", NULL_MECHANISM_ROW],
    ])("leaves %s unmarked", async (_label, row) => {
      await applyStatements(client, MIGRATION_BODY_STATEMENTS);

      expect(await readOriginated(client, row.number)).toBe(false);
    });
  }
);

describe.skipIf(!DATABASE_URL)("ISS-8462 marker migration atomicity", () => {
  it("holds the table against a concurrent reconcile write until the origin assignment commits", async () => {
    const migrator = new Client({ connectionString: DATABASE_URL });
    const reconciler = new Client({ connectionString: DATABASE_URL });
    await migrator.connect();
    await reconciler.connect();

    try {
      await createProbeSchema(migrator);
      await reconciler.query(`SET search_path = "${PROBE_SCHEMA}", public`);
      await reconciler.query(`SET lock_timeout = '${CONTENDED_LOCK_TIMEOUT}'`);

      const before = await reconciler.query(RELABEL_SQL);
      expect(before.rowCount).toBe(1);
      await reconciler.query(
        `UPDATE "pull_request_detail" SET "fetch_mechanism" = 'desktop_sync' WHERE "number" = ${DESKTOP_SYNC_ROW.number}`
      );

      const uncommitted = MIGRATION_STATEMENTS.slice(
        0,
        MIGRATION_STATEMENTS.length - 1
      );
      await applyStatements(migrator, uncommitted);

      await expect(reconciler.query(RELABEL_SQL)).rejects.toMatchObject({
        code: LOCK_NOT_AVAILABLE,
      });

      await migrator.query("COMMIT");

      const { rows } = await migrator.query<{ desktopOriginated: boolean }>(
        `SELECT "desktop_originated" AS "desktopOriginated"
         FROM "pull_request_detail" WHERE "number" = $1`,
        [DESKTOP_SYNC_ROW.number]
      );
      expect(rows[0]?.desktopOriginated).toBe(true);
    } finally {
      await migrator.query("ROLLBACK").catch(() => undefined);
      await migrator
        .query(`DROP SCHEMA IF EXISTS "${PROBE_SCHEMA}" CASCADE`)
        .catch(() => undefined);
      await migrator.end();
      await reconciler.end();
    }
  });
});

const RELABEL_SQL = `UPDATE "pull_request_detail"
   SET "fetch_mechanism" = 'graphql'
   WHERE "number" = ${DESKTOP_SYNC_ROW.number}`;

async function applyStatements(
  target: Client,
  statements: string[]
): Promise<void> {
  for (const statement of statements) {
    await target.query(statement);
  }
}

async function createProbeSchema(target: Client): Promise<void> {
  await target.query(`DROP SCHEMA IF EXISTS "${PROBE_SCHEMA}" CASCADE`);
  await target.query(`CREATE SCHEMA "${PROBE_SCHEMA}"`);
  await target.query(`SET search_path = "${PROBE_SCHEMA}", public`);
  await target.query(
    `CREATE TABLE "pull_request_detail"
       (LIKE public."pull_request_detail" INCLUDING DEFAULTS)`
  );
  await target.query(
    'ALTER TABLE "pull_request_detail" DROP COLUMN "desktop_originated"'
  );
  await target.query(
    `INSERT INTO "pull_request_detail"
       ("id", "organization_id", "branch_artifact_id", "repository_full_name", "number", "fetch_mechanism")
     VALUES (gen_random_uuid(), $1, $2, 'acme/widgets', $3, $4)`,
    [ORG_ID, BRANCH_ARTIFACT_ID, DESKTOP_SYNC_ROW.number, "desktop_sync"]
  );
}

async function readOriginated(
  client: Client,
  number: number
): Promise<boolean | null> {
  const { rows } = await client.query<{ desktopOriginated: boolean }>(
    `SELECT "desktop_originated" AS "desktopOriginated"
     FROM "pull_request_detail"
     WHERE "organization_id" = $1 AND "number" = $2`,
    [ORG_ID, number]
  );
  return rows[0]?.desktopOriginated ?? null;
}

async function seedFixture(client: Client): Promise<void> {
  await client.query(
    `INSERT INTO "organizations" ("id", "clerk_id", "name", "slug", "updated_at")
     VALUES ($1, $2, 'ISS-8462 Org', $3, now())`,
    [ORG_ID, `org_${ORG_ID}`, `iss8462-${ORG_ID}`]
  );
  await client.query(
    `INSERT INTO "artifacts" ("id", "organization_id", "type", "name", "status", "updated_at")
     VALUES ($1, $2, 'BRANCH', 'iss8462-branch', 'OPEN', now())`,
    [BRANCH_ARTIFACT_ID, ORG_ID]
  );

  for (const row of [
    DESKTOP_SYNC_ROW,
    RECONCILED_ROW,
    WEBHOOK_ROW,
    NULL_MECHANISM_ROW,
  ]) {
    await client.query(
      `INSERT INTO "pull_request_detail"
         ("organization_id", "branch_artifact_id", "repository_full_name", "number", "fetch_mechanism")
       VALUES ($1, $2, 'acme/widgets', $3, $4)`,
      [ORG_ID, BRANCH_ARTIFACT_ID, row.number, row.mechanism]
    );
  }
}
