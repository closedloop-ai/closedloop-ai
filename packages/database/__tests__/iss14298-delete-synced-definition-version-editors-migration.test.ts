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

const MIGRATIONS = [
  "20261117215434_iss14298_delete_synced_definition_version_editors",
  "20261118160000_iss14356_redelete_synced_definition_version_editors",
] as const;

const DATABASE_URL = process.env.DATABASE_URL;

const ORGS = [
  {
    orgId: "019f1429-0000-7000-8000-000000000001",
    userId: "019f1429-0000-7000-8000-000000000002",
    versionId: "019f1429-0000-7000-8000-000000000003",
  },
  {
    orgId: "019f1429-0000-7000-8000-000000000011",
    userId: "019f1429-0000-7000-8000-000000000012",
    versionId: "019f1429-0000-7000-8000-000000000013",
  },
] as const;

const FORK_AUTHOR_ID = "019f1429-0000-7000-8000-000000000004";
const AUTHORED_SOURCE = "authored";

describe.skipIf(!DATABASE_URL).each(MIGRATIONS)(
  "%s deletes synced DefinitionVersionEditor rows",
  (migration) => {
    const MIGRATION_SQL = readFileSync(
      join(
        import.meta.dirname,
        "..",
        "prisma",
        "migrations",
        migration,
        "migration.sql"
      ),
      "utf8"
    );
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
      for (const [index, seed] of ORGS.entries()) {
        await client.query(
          `INSERT INTO "organizations" ("id", "clerk_id", "name", "slug", "updated_at")
           VALUES ($1, $2, $2, $2, now())`,
          [seed.orgId, `iss14298-org-${index}`]
        );
        await client.query(
          `INSERT INTO "users" ("id", "clerk_id", "organization_id", "email", "updated_at")
           VALUES ($1, $2, $3, $4, now())`,
          [
            seed.userId,
            `clerk_user_iss14298_${index}`,
            seed.orgId,
            `iss14298-${index}@example.test`,
          ]
        );
        await client.query(
          `INSERT INTO "definition_versions"
             ("id", "organization_id", "component_kind", "definition_hash",
              "normalizer_contract_version", "content", "updated_at")
           VALUES ($1, $2, 'skill', $3, 1, '# body', now())`,
          [seed.versionId, seed.orgId, String(index).repeat(64)]
        );
        await client.query(
          `INSERT INTO "definition_version_editors"
             ("id", "definition_version_id", "user_id", "updated_at")
           VALUES (gen_random_uuid(), $1, $2, now())`,
          [seed.versionId, seed.userId]
        );
      }
      const forkOrg = ORGS[0];
      await client.query(
        `INSERT INTO "users" ("id", "clerk_id", "organization_id", "email", "updated_at")
         VALUES ($1, 'clerk_user_iss14298_fork', $2, 'iss14298-fork@example.test', now())`,
        [FORK_AUTHOR_ID, forkOrg.orgId]
      );
      await client.query(
        `INSERT INTO "definition_version_editors"
           ("id", "definition_version_id", "user_id", "updated_at")
         VALUES (gen_random_uuid(), $1, $2, now())`,
        [forkOrg.versionId, FORK_AUTHOR_ID]
      );
      await insertComponentVersion(client, {
        orgId: forkOrg.orgId,
        versionId: forkOrg.versionId,
        source: AUTHORED_SOURCE,
        authoredById: FORK_AUTHOR_ID,
        contentHash: "fork",
      });
      await insertComponentVersion(client, {
        orgId: forkOrg.orgId,
        versionId: forkOrg.versionId,
        source: "",
        authoredById: forkOrg.userId,
        contentHash: "observed",
      });
      await insertComponentVersion(client, {
        orgId: ORGS[1].orgId,
        versionId: ORGS[1].versionId,
        source: AUTHORED_SOURCE,
        authoredById: forkOrg.userId,
        contentHash: "elsewhere",
      });
      await insertComponentVersion(client, {
        orgId: ORGS[1].orgId,
        versionId: ORGS[1].versionId,
        source: AUTHORED_SOURCE,
        authoredById: null,
        contentHash: "orphan",
      });
    });

    afterEach(async () => {
      await client.query("ROLLBACK");
    });

    it("keeps the canvas fork's editor row and deletes every sync-written row", async () => {
      await client.query(MIGRATION_SQL);

      const editors = await client.query(
        `SELECT "definition_version_id" AS "versionId", "user_id" AS "userId"
         FROM "definition_version_editors"
         WHERE "definition_version_id" = ANY($1::uuid[])`,
        [ORGS.map((seed) => seed.versionId)]
      );
      expect(editors.rows).toEqual([
        { versionId: ORGS[0].versionId, userId: FORK_AUTHOR_ID },
      ]);
      const versions = await client.query(
        `SELECT count(*)::int AS n FROM "definition_versions" WHERE "id" = ANY($1::uuid[])`,
        [ORGS.map((seed) => seed.versionId)]
      );
      expect(versions.rows[0].n).toBe(ORGS.length);
      const users = await client.query(
        `SELECT count(*)::int AS n FROM "users" WHERE "id" = ANY($1::uuid[])`,
        [ORGS.map((seed) => seed.userId)]
      );
      expect(users.rows[0].n).toBe(ORGS.length);
    });

    it("is idempotent: a re-run deletes nothing and does not raise", async () => {
      await client.query(MIGRATION_SQL);
      await client.query(MIGRATION_SQL);

      const editors = await client.query(
        `SELECT "user_id" AS "userId" FROM "definition_version_editors"
         WHERE "definition_version_id" = ANY($1::uuid[])`,
        [ORGS.map((seed) => seed.versionId)]
      );
      expect(editors.rows).toEqual([{ userId: FORK_AUTHOR_ID }]);
    });
  }
);

async function insertComponentVersion(
  client: Client,
  row: {
    orgId: string;
    versionId: string;
    source: string;
    authoredById: string | null;
    contentHash: string;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO "agent_component_versions"
       ("id", "organization_id", "component_kind", "component_key", "source",
        "content_hash", "content", "definition_version_id", "authored_by_id",
        "updated_at")
     VALUES (gen_random_uuid(), $1, 'skill', 'reviewer', $2, $3, '# body', $4, $5, now())`,
    [row.orgId, row.source, row.contentHash, row.versionId, row.authoredById]
  );
}
