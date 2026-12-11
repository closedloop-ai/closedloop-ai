/**
 * ISS-15064. Which tables `vacuumWorkerDatabaseResidue` vacuums is decided in
 * SQL, by autovacuum's own dead-tuple threshold, so it is asserted here against
 * Postgres. Its wiring into the setup file is asserted in
 * `__tests__/unit/worker-databases.test.ts`.
 */
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it } from "vitest";
import { vacuumWorkerDatabaseResidue } from "@/__tests__/support/integration/worker-databases";
import { withFixtureClient } from "@/__tests__/utils/fixture-db";

const PURPOSE = "the ISS-15064 residue vacuum suite";
const DUE_TABLE = "iss15064_vacuum_due";
const NOT_DUE_TABLE = "iss15064_vacuum_not_due";

type VacuumStats = {
  relname: string;
  deadTuples: number;
  vacuums: number;
  analyzes: number;
};

describe.skipIf(!keys().DATABASE_URL)(
  "vacuumWorkerDatabaseResidue (ISS-15064)",
  () => {
    afterAll(() =>
      withFixtureClient(PURPOSE, (client) =>
        client.query(`DROP TABLE IF EXISTS ${DUE_TABLE}, ${NOT_DUE_TABLE}`)
      )
    );

    it("vacuums and analyzes a table past autovacuum's dead-tuple threshold and leaves one at it", async () => {
      const threshold = await withFixtureClient(PURPOSE, async (client) => {
        const setting = await client.query<{ threshold: number }>(
          "SELECT current_setting('autovacuum_vacuum_threshold')::int AS threshold"
        );
        const value = setting.rows[0]?.threshold ?? 0;
        for (const [table, deadTuples] of [
          [DUE_TABLE, value + 1],
          [NOT_DUE_TABLE, value],
        ] as const) {
          // Autovacuum off, so it cannot clear the due table first and leave
          // the vacuum under test nothing to do.
          await client.query(
            `CREATE TABLE ${table} (id integer PRIMARY KEY) WITH (autovacuum_enabled = false)`
          );
          await client.query(
            `INSERT INTO ${table} SELECT generate_series(1, $1::int)`,
            [deadTuples]
          );
          await client.query(`DELETE FROM ${table}`);
        }
        // Publish this backend's dead-tuple counts before the vacuum reads them.
        await client.query("SELECT pg_stat_force_next_flush()");
        return value;
      });

      await vacuumWorkerDatabaseResidue(process.env);

      const stats = await withFixtureClient(PURPOSE, (client) =>
        client.query<VacuumStats>(
          `SELECT relname,
                  n_dead_tup::int AS "deadTuples",
                  vacuum_count::int AS vacuums,
                  analyze_count::int AS analyzes
             FROM pg_stat_user_tables
            WHERE relname = ANY($1::text[])
            ORDER BY relname`,
          [[DUE_TABLE, NOT_DUE_TABLE]]
        )
      );
      expect(threshold).toBeGreaterThan(0);
      expect(stats.rows).toEqual([
        { relname: DUE_TABLE, deadTuples: 0, vacuums: 1, analyzes: 1 },
        {
          relname: NOT_DUE_TABLE,
          deadTuples: threshold,
          vacuums: 0,
          analyzes: 0,
        },
      ]);
    });
  }
);
