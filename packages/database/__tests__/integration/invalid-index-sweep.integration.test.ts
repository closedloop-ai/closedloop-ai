import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSslClient, quoteIdentifier } from "../../scripts/db-utils";
import {
  formatMigrateCompletionLine,
  sweepInvalidIndexes,
} from "../../scripts/invalid-index-sweep";

const DATABASE_URL = process.env.DATABASE_URL;
const TEST_SCHEMA = "iss4601_invalid_index_sweep_it";
const TABLE = "sweep_target";
const INVALID_INDEX = "sweep_target_key_uidx";
const HEALTHY_INDEX = "sweep_target_payload_idx";

function requireUrl(): string {
  if (!DATABASE_URL) {
    throw new Error("DATABASE_URL is required for this integration test");
  }
  return DATABASE_URL;
}

async function withClient<T>(
  run: (client: {
    query: (text: string, values?: unknown[]) => Promise<unknown>;
  }) => Promise<T>
): Promise<T> {
  const client = createSslClient(requireUrl());
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function seedInvalidIndex(): Promise<void> {
  const schema = quoteIdentifier(TEST_SCHEMA);
  await withClient(async (client) => {
    await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(
      `CREATE TABLE ${schema}.${quoteIdentifier(TABLE)} ("key" int NOT NULL, "payload" text)`
    );
    await client.query(
      `INSERT INTO ${schema}.${quoteIdentifier(TABLE)} ("key", "payload") VALUES (1, 'a'), (1, 'b'), (2, 'c')`
    );
    await client.query(
      `CREATE INDEX ${quoteIdentifier(HEALTHY_INDEX)} ON ${schema}.${quoteIdentifier(TABLE)} ("payload")`
    );
    let concurrentBuildFailed = false;
    try {
      await client.query(
        `CREATE UNIQUE INDEX CONCURRENTLY ${quoteIdentifier(INVALID_INDEX)} ON ${schema}.${quoteIdentifier(TABLE)} ("key")`
      );
    } catch {
      concurrentBuildFailed = true;
    }
    if (!concurrentBuildFailed) {
      throw new Error(
        "fixture invalid: the unique concurrent build over duplicate keys succeeded, so no INVALID index was produced"
      );
    }
  });
}

describe.skipIf(!DATABASE_URL)(
  "sweepInvalidIndexes against a real invalid index (ISS-4601)",
  () => {
    beforeAll(async () => {
      await seedInvalidIndex();
    });

    afterAll(async () => {
      await withClient((client) =>
        client.query(
          `DROP SCHEMA IF EXISTS ${quoteIdentifier(TEST_SCHEMA)} CASCADE`
        )
      );
    });

    it("leaves a remnant that name-based checks cannot distinguish from a healthy index", async () => {
      const listed = await withClient((client) =>
        client.query(
          "SELECT indexname FROM pg_indexes WHERE schemaname = $1 ORDER BY indexname",
          [TEST_SCHEMA]
        )
      );
      const names = (listed as { rows: { indexname: string }[] }).rows.map(
        (row) => row.indexname
      );
      expect(names).toContain(INVALID_INDEX);
      expect(names).toContain(HEALTHY_INDEX);
    });

    it("reports success while silently no-oping when the build is retried with IF NOT EXISTS", async () => {
      await withClient((client) =>
        client.query(
          `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ${quoteIdentifier(INVALID_INDEX)} ON ${quoteIdentifier(TEST_SCHEMA)}.${quoteIdentifier(TABLE)} ("key")`
        )
      );
      const stillInvalid = await withClient((client) =>
        client.query(
          `SELECT indisvalid FROM pg_index WHERE indexrelid = '${quoteIdentifier(TEST_SCHEMA)}.${quoteIdentifier(INVALID_INDEX)}'::regclass`
        )
      );
      expect(
        (stillInvalid as { rows: { indisvalid: boolean }[] }).rows[0].indisvalid
      ).toBe(false);
    });

    it("names the invalid index, its table, and the concurrent recovery commands", async () => {
      const warnings: string[] = [];
      const found = await sweepInvalidIndexes(requireUrl(), TEST_SCHEMA, {
        logger: { warn: (message) => warnings.push(message) },
      });

      expect(found).not.toBeNull();
      expect(found?.map((index) => index.name)).toEqual([INVALID_INDEX]);
      expect(found?.[0]).toMatchObject({
        schema: TEST_SCHEMA,
        table: TABLE,
      });

      const report = warnings.join("\n");
      expect(report).toContain(`${TEST_SCHEMA}.${INVALID_INDEX}`);
      expect(report).toContain("SET lock_timeout = '5s';");
      expect(report).toContain(
        `DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdentifier(TEST_SCHEMA)}.${quoteIdentifier(INVALID_INDEX)};`
      );
      expect(report).toContain(
        `CREATE UNIQUE INDEX CONCURRENTLY ${INVALID_INDEX} ON ${TEST_SCHEMA}.${TABLE} USING btree (key);`
      );
      expect(report).toContain("indisvalid");
      expect(found?.[0].ready).toBe(false);
      expect(report).toContain("(its first build pass never finished)");
      expect(report).toContain("RECORDED APPLIED");
      expect(report).toContain("NOT RECORDED APPLIED");
    });

    it("makes the deploy report a qualified, non-clean completion", async () => {
      const found = await sweepInvalidIndexes(requireUrl(), TEST_SCHEMA, {
        logger: { warn: () => undefined },
      });

      const line = formatMigrateCompletionLine(found);
      expect(line).not.toContain("✓ Migrations completed successfully");
      expect(line).toContain("NOT a clean deploy");
      expect(line).toContain(`${TEST_SCHEMA}.${INVALID_INDEX}`);
    });

    it("excludes a build that is still running, so the recipe never targets live work", async () => {
      const schema = quoteIdentifier(TEST_SCHEMA);
      const inFlight = "sweep_target_payload_inflight_idx";
      const blocker = createSslClient(requireUrl());
      const builder = createSslClient(requireUrl());
      await blocker.connect();
      await builder.connect();
      try {
        await blocker.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
        await blocker.query(`SELECT count(*) FROM ${schema}."${TABLE}"`);

        const building = builder
          .query(
            `CREATE INDEX CONCURRENTLY ${quoteIdentifier(inFlight)} ON ${schema}."${TABLE}" ("payload")`
          )
          .catch(() => undefined);

        let registered = false;
        for (let attempt = 0; attempt < 100 && !registered; attempt++) {
          const progress = await withClient((client) =>
            client.query(
              "SELECT count(*)::int AS n FROM pg_stat_progress_create_index WHERE index_relid = to_regclass($1)::oid",
              [`${TEST_SCHEMA}.${inFlight}`]
            )
          );
          registered = (progress as { rows: { n: number }[] }).rows[0].n > 0;
          if (!registered) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
        expect(registered).toBe(true);

        const state = await withClient((client) =>
          client.query(
            "SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass($1)::oid",
            [`${TEST_SCHEMA}.${inFlight}`]
          )
        );
        expect(
          (state as { rows: { indisvalid: boolean }[] }).rows[0].indisvalid
        ).toBe(false);

        const found = await sweepInvalidIndexes(requireUrl(), TEST_SCHEMA, {
          logger: { warn: () => undefined },
        });
        expect(found?.map((index) => index.name)).not.toContain(inFlight);

        await blocker.query("COMMIT");
        await building;
      } finally {
        await blocker.query("ROLLBACK").catch(() => undefined);
        await blocker.end().catch(() => undefined);
        await builder.end().catch(() => undefined);
        await withClient((client) =>
          client.query(
            `DROP INDEX IF EXISTS ${schema}.${quoteIdentifier(inFlight)}`
          )
        );
      }
    });

    it("excludes an index being DROPPED CONCURRENTLY — the recipe must not target a deliberate removal", async () => {
      const schema = quoteIdentifier(TEST_SCHEMA);
      const doomed = "sweep_target_doomed_idx";
      const blocker = createSslClient(requireUrl());
      const dropper = createSslClient(requireUrl());
      await blocker.connect();
      await dropper.connect();
      try {
        await withClient((client) =>
          client.query(
            `CREATE INDEX ${quoteIdentifier(doomed)} ON ${schema}."${TABLE}" ("payload")`
          )
        );

        await blocker.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
        await blocker.query(`SELECT count(*) FROM ${schema}."${TABLE}"`);

        const dropping = dropper
          .query(`DROP INDEX CONCURRENTLY ${schema}.${quoteIdentifier(doomed)}`)
          .catch(() => undefined);

        let clearedValid = false;
        for (let attempt = 0; attempt < 100 && !clearedValid; attempt++) {
          const state = await withClient((client) =>
            client.query(
              "SELECT count(*)::int AS n FROM pg_index WHERE indexrelid = to_regclass($1)::oid AND NOT indisvalid AND indislive",
              [`${TEST_SCHEMA}.${doomed}`]
            )
          );
          clearedValid = (state as { rows: { n: number }[] }).rows[0].n > 0;
          if (!clearedValid) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
        expect(clearedValid).toBe(true);

        const progress = await withClient((client) =>
          client.query(
            "SELECT count(*)::int AS n FROM pg_stat_progress_create_index WHERE index_relid = to_regclass($1)::oid",
            [`${TEST_SCHEMA}.${doomed}`]
          )
        );
        expect((progress as { rows: { n: number }[] }).rows[0].n).toBe(0);

        const found = await sweepInvalidIndexes(requireUrl(), TEST_SCHEMA, {
          logger: { warn: () => undefined },
        });
        expect(found?.map((index) => index.name)).not.toContain(doomed);

        await blocker.query("COMMIT");
        await dropping;
      } finally {
        await blocker.query("ROLLBACK").catch(() => undefined);
        await blocker.end().catch(() => undefined);
        await dropper.end().catch(() => undefined);
        await withClient((client) =>
          client.query(
            `DROP INDEX IF EXISTS ${schema}.${quoteIdentifier(doomed)}`
          )
        );
      }
    });

    it("reports a schema with no invalid index as verifiably clean", async () => {
      const cleanSchema = quoteIdentifier(`${TEST_SCHEMA}_clean`);
      await withClient(async (client) => {
        await client.query(`DROP SCHEMA IF EXISTS ${cleanSchema} CASCADE`);
        await client.query(`CREATE SCHEMA ${cleanSchema}`);
        await client.query(`CREATE TABLE ${cleanSchema}."t" ("a" int)`);
        await client.query(`CREATE INDEX ON ${cleanSchema}."t" ("a")`);
      });
      try {
        const present = await withClient((client) =>
          client.query(
            "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname = $1",
            [`${TEST_SCHEMA}_clean`]
          )
        );
        expect((present as { rows: { n: number }[] }).rows[0].n).toBe(1);

        const found = await sweepInvalidIndexes(
          requireUrl(),
          `${TEST_SCHEMA}_clean`,
          { logger: { warn: () => undefined } }
        );

        expect(found).toEqual([]);
        expect(formatMigrateCompletionLine(found)).toBe(
          "✓ Migrations completed successfully"
        );
      } finally {
        await withClient((client) =>
          client.query(`DROP SCHEMA IF EXISTS ${cleanSchema} CASCADE`)
        );
      }
    });
  }
);
