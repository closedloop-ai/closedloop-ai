import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DATABASE_URL = process.env.DATABASE_URL;

const TABLE = "project_rank_events";
const ARRAY_COLUMN = "ordered_artifact_ids";
const UNIQUE_INDEX =
  "project_rank_events_organization_id_project_id_idempotency__key";
const READ_INDEX = "project_rank_events_project_id_created_at_idx";
const PROJECT_FK = "project_rank_events_project_id_fkey";

const CASCADE_ACTION = "c";

type ColumnRow = { notNull: boolean; udtName: string };
type IndexRow = { isUnique: boolean; columns: string[] };
type ForeignKeyRow = {
  referencedTable: string;
  columns: string[];
  onDelete: string;
  onUpdate: string;
};

describe.skipIf(!DATABASE_URL)("ISS-8999 project_rank_events DDL", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it("requires the committed order on every row", async () => {
    const column = await readColumn(client, ARRAY_COLUMN);

    expect(column).toEqual<ColumnRow>({ notNull: true, udtName: "_uuid" });
  });

  it("keys the replay claim on organization, project, and idempotency key", async () => {
    const index = await readIndex(client, UNIQUE_INDEX);

    expect(index).toEqual<IndexRow>({
      isUnique: true,
      columns: ["organization_id", "project_id", "idempotency_key"],
    });
  });

  it("serves the per-project event read newest-first", async () => {
    const index = await readIndex(client, READ_INDEX);

    expect(index).toEqual<IndexRow>({
      isUnique: false,
      columns: ["project_id", "created_at"],
    });
  });

  it("cascades event rows away with their project", async () => {
    const foreignKey = await readForeignKey(client, PROJECT_FK);

    expect(foreignKey).toEqual<ForeignKeyRow>({
      referencedTable: "projects",
      columns: ["project_id"],
      onDelete: CASCADE_ACTION,
      onUpdate: CASCADE_ACTION,
    });
  });
});

async function readColumn(
  client: Client,
  columnName: string
): Promise<ColumnRow | null> {
  const result = await client.query<{ attnotnull: boolean; udt: string }>(
    `SELECT a.attnotnull, t.typname AS udt
       FROM pg_attribute a
       JOIN pg_type t ON t.oid = a.atttypid
      WHERE a.attrelid = $1::regclass
        AND a.attname = $2
        AND a.attnum > 0
        AND NOT a.attisdropped`,
    [TABLE, columnName]
  );
  const row = result.rows[0];
  return row ? { notNull: row.attnotnull, udtName: row.udt } : null;
}

async function readIndex(
  client: Client,
  indexName: string
): Promise<IndexRow | null> {
  const result = await client.query<{
    indisunique: boolean;
    columns: string[];
  }>(
    `SELECT i.indisunique,
            array_agg(a.attname::text ORDER BY k.ordinality) AS columns
       FROM pg_index i
       JOIN pg_class c ON c.oid = i.indexrelid
       CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ordinality)
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
      WHERE i.indrelid = $1::regclass
        AND c.relname = $2
      GROUP BY i.indisunique`,
    [TABLE, indexName]
  );
  const row = result.rows[0];
  return row ? { isUnique: row.indisunique, columns: row.columns } : null;
}

async function readForeignKey(
  client: Client,
  constraintName: string
): Promise<ForeignKeyRow | null> {
  const result = await client.query<{
    referenced: string;
    columns: string[];
    confdeltype: string;
    confupdtype: string;
  }>(
    `SELECT confrelid::regclass::text AS referenced,
            (SELECT array_agg(a.attname::text ORDER BY k.ordinality)
               FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ordinality)
               JOIN pg_attribute a
                 ON a.attrelid = con.conrelid AND a.attnum = k.attnum) AS columns,
            con.confdeltype,
            con.confupdtype
       FROM pg_constraint con
      WHERE con.conrelid = $1::regclass
        AND con.conname = $2
        AND con.contype = 'f'`,
    [TABLE, constraintName]
  );
  const row = result.rows[0];
  return row
    ? {
        referencedTable: row.referenced,
        columns: row.columns,
        onDelete: row.confdeltype,
        onUpdate: row.confupdtype,
      }
    : null;
}
