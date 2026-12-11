import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createSslClient,
  migrationChecksum,
  quoteIdentifier,
  readMigrationSql,
} from "../../scripts/db-utils";
import { migrationsToPrestampForPreview } from "../../scripts/preview-heavy-migrations";
import { prestampSkippableMigrationsViaSql } from "../../scripts/preview-prestamp";

const DATABASE_URL = process.env.DATABASE_URL;
const TEST_SCHEMA = "preview_iss4600_prestamp_it";
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const EXPECTED = migrationsToPrestampForPreview(TEST_SCHEMA);

function requireUrl(): string {
  if (!DATABASE_URL) {
    throw new Error("DATABASE_URL is required for this integration test");
  }
  return DATABASE_URL;
}

function fakeMigrationSql(migrationName: string): string {
  return `-- ${migrationName}\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_${migrationName}" ON "t" ("c");\n`;
}

async function withClient<T>(
  fn: (q: (sql: string) => Promise<unknown>) => Promise<T>
) {
  const client = createSslClient(requireUrl());
  await client.connect();
  try {
    return await fn((sql: string) => client.query(sql));
  } finally {
    await client.end();
  }
}

async function stampedRows(): Promise<
  { migration_name: string; checksum: string }[]
> {
  const client = createSslClient(requireUrl());
  await client.connect();
  try {
    const result = await client.query(
      `SELECT "migration_name", "checksum" FROM ${quoteIdentifier(TEST_SCHEMA)}."_prisma_migrations" ORDER BY "migration_name"`
    );
    return result.rows as { migration_name: string; checksum: string }[];
  } finally {
    await client.end();
  }
}

async function baseTableNames(schema: string): Promise<string[]> {
  const client = createSslClient(requireUrl());
  await client.connect();
  try {
    const result = await client.query(
      "SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = $1 ORDER BY tablename",
      [schema]
    );
    return (result.rows as { tablename: string }[]).map((row) => row.tablename);
  } finally {
    await client.end();
  }
}

async function stampedRowCountIn(schema: string): Promise<number> {
  const client = createSslClient(requireUrl());
  await client.connect();
  try {
    const present = await client.query(
      "SELECT to_regclass($1) IS NOT NULL AS present",
      [`${schema}._prisma_migrations`]
    );
    if (!(present.rows as { present: boolean }[])[0].present) {
      return -1;
    }
    const result = await client.query(
      `SELECT count(*)::int AS n FROM ${quoteIdentifier(schema)}."_prisma_migrations"`
    );
    return (result.rows as { n: number }[])[0].n;
  } finally {
    await client.end();
  }
}

async function prismaWrittenChecksums(): Promise<Map<string, string>> {
  const client = createSslClient(requireUrl());
  await client.connect();
  try {
    const result = await client.query(
      `SELECT "migration_name", "checksum" FROM public."_prisma_migrations" WHERE "migration_name" = ANY($1::text[])`,
      [[...EXPECTED]]
    );
    return new Map(
      (result.rows as { migration_name: string; checksum: string }[]).map(
        (row) => [row.migration_name, row.checksum]
      )
    );
  } finally {
    await client.end();
  }
}

describe.skipIf(!DATABASE_URL)(
  "prestampSkippableMigrationsViaSql against a real Postgres (ISS-4600)",
  () => {
    beforeAll(async () => {
      await withClient(async (q) => {
        await q(
          `DROP SCHEMA IF EXISTS ${quoteIdentifier(TEST_SCHEMA)} CASCADE`
        );
        await q(`CREATE SCHEMA ${quoteIdentifier(TEST_SCHEMA)}`);
      });
    });

    afterAll(async () => {
      await withClient(async (q) => {
        await q(
          `DROP SCHEMA IF EXISTS ${quoteIdentifier(TEST_SCHEMA)} CASCADE`
        );
      });
    });

    it("executes the real stamp statement and writes one applied row per migration", async () => {
      await prestampSkippableMigrationsViaSql(requireUrl(), TEST_SCHEMA, {
        readMigrationSql: fakeMigrationSql,
        logger: { log: () => undefined, warn: () => undefined },
      });

      const rows = await stampedRows();
      expect(rows.map((r) => r.migration_name)).toEqual([...EXPECTED].sort());
      for (const row of rows) {
        expect(row.checksum).toMatch(SHA256_HEX_RE);
      }
    });

    it("is idempotent: a redeploy stamps nothing further and duplicates no row", async () => {
      await prestampSkippableMigrationsViaSql(requireUrl(), TEST_SCHEMA, {
        readMigrationSql: fakeMigrationSql,
        logger: { log: () => undefined, warn: () => undefined },
      });

      const rows = await stampedRows();
      expect(rows).toHaveLength(EXPECTED.length);
    });

    it("creates _prisma_migrations itself when the preview schema is bare", async () => {
      const bareSchema = `${TEST_SCHEMA}_bare`;
      await withClient(async (q) => {
        await q(`DROP SCHEMA IF EXISTS ${quoteIdentifier(bareSchema)} CASCADE`);
        await q(`CREATE SCHEMA ${quoteIdentifier(bareSchema)}`);
      });

      await prestampSkippableMigrationsViaSql(requireUrl(), bareSchema, {
        readMigrationSql: fakeMigrationSql,
        logger: { log: () => undefined, warn: () => undefined },
      });

      const client = createSslClient(requireUrl());
      await client.connect();
      try {
        const result = await client.query(
          `SELECT count(*)::int AS n FROM ${quoteIdentifier(bareSchema)}."_prisma_migrations"`
        );
        expect((result.rows as { n: number }[])[0].n).toBe(EXPECTED.length);
      } finally {
        await client.query(
          `DROP SCHEMA IF EXISTS ${quoteIdentifier(bareSchema)} CASCADE`
        );
        await client.end();
      }
    });

    async function prestampOutcome(suffix: string, ddl: readonly string[]) {
      const schema = `${TEST_SCHEMA}_${suffix}`;
      const quoted = quoteIdentifier(schema);
      try {
        await withClient(async (q) => {
          await q(`DROP SCHEMA IF EXISTS ${quoted} CASCADE`);
          await q(`CREATE SCHEMA ${quoted}`);
          for (const statement of ddl) {
            await q(statement.replaceAll("@S@", quoted));
          }
        });
        const before = await baseTableNames(schema);
        await prestampSkippableMigrationsViaSql(requireUrl(), schema, {
          readMigrationSql: fakeMigrationSql,
          logger: { log: () => undefined, warn: () => undefined },
        });
        return { before, stampedRows: await stampedRowCountIn(schema) };
      } finally {
        await withClient((q) => q(`DROP SCHEMA IF EXISTS ${quoted} CASCADE`));
      }
    }

    it("declines to stamp a schema seeded with a table and NO history, leaving P3005's precondition intact (ISS-6466)", async () => {
      const outcome = await prestampOutcome("stale", [
        `CREATE TABLE @S@."scratch" (id int PRIMARY KEY)`,
      ]);

      expect(outcome.before).toEqual(["scratch"]);
      expect(outcome.stampedRows).toBe(-1);
    });

    it("still stamps a schema that holds BOTH a table and its migration history (ISS-6466)", async () => {
      const outcome = await prestampOutcome("steady", [
        `CREATE TABLE @S@."scratch" (id int PRIMARY KEY)`,
        `CREATE TABLE @S@."_prisma_migrations" (
          "id" VARCHAR(36) NOT NULL,
          "checksum" VARCHAR(64) NOT NULL,
          "finished_at" TIMESTAMPTZ,
          "migration_name" VARCHAR(255) NOT NULL,
          "logs" TEXT,
          "rolled_back_at" TIMESTAMPTZ,
          "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
          "applied_steps_count" INTEGER NOT NULL DEFAULT 0,
          CONSTRAINT "_prisma_migrations_pkey2" PRIMARY KEY ("id")
        )`,
      ]);

      expect(outcome.before).toEqual(["_prisma_migrations", "scratch"]);
      expect(outcome.stampedRows).toBe(EXPECTED.length);
    });

    it("still stamps a schema holding only a PARTITIONED parent, which Prisma does not count (ISS-6466)", async () => {
      const outcome = await prestampOutcome("partitioned", [
        `CREATE TABLE @S@."p" (id int) PARTITION BY RANGE (id)`,
      ]);

      expect(outcome.before).toEqual(["p"]);
      expect(outcome.stampedRows).toBe(EXPECTED.length);
    });

    it("derives exactly the checksum Prisma itself wrote, for every migration in scope (ISS-5788)", async () => {
      const prismaChecksums = await prismaWrittenChecksums();

      expect([...prismaChecksums.keys()].sort()).toEqual([...EXPECTED].sort());
      for (const migrationName of EXPECTED) {
        expect(prismaChecksums.get(migrationName)).toBe(
          migrationChecksum(readMigrationSql(migrationName))
        );
      }
    });
  }
);
