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

const MIGRATION = "20261118050000_iss14377_session_mesh_presence_label";
const MIGRATION_SQL = readFileSync(
  join(
    import.meta.dirname,
    "..",
    "..",
    "prisma",
    "migrations",
    MIGRATION,
    "migration.sql"
  ),
  "utf8"
);

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)(
  "ISS-14377 session mesh presence label migration",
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
        'ALTER TABLE "session_mesh_presences" DROP COLUMN "label"'
      );
    });

    afterEach(async () => {
      await client.query("ROLLBACK");
    });

    it("AC-2 adds a nullable text column with no default, so every existing row reads as having no label", async () => {
      expect(await labelColumn(client)).toEqual([]);

      await client.query(MIGRATION_SQL);

      expect(await labelColumn(client)).toEqual([
        { data_type: "text", is_nullable: "YES", column_default: null },
      ]);
    });

    it("AC-2 leaves the table's other columns as they were", async () => {
      const before = await otherColumns(client);

      await client.query(MIGRATION_SQL);

      expect(await otherColumns(client)).toEqual(before);
    });
  }
);

async function labelColumn(client: Client) {
  const { rows } = await client.query(
    `SELECT data_type, is_nullable, column_default
       FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'session_mesh_presences'
        AND column_name = 'label'`
  );
  return rows;
}

async function otherColumns(client: Client) {
  const { rows } = await client.query(
    `SELECT column_name, data_type, is_nullable, column_default
       FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'session_mesh_presences'
        AND column_name <> 'label'
      ORDER BY column_name`
  );
  return rows;
}
