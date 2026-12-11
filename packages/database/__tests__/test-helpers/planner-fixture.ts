import { randomUUID } from "node:crypto";
import { settleAll } from "./settle-all";

type RawExecutor = {
  $executeRawUnsafe(sql: string, ...values: unknown[]): Promise<number>;
};

export const PLANNER_DECOY_ORG_COUNT = 11;

export function makePlannerDecoyOrgIds(
  count: number = PLANNER_DECOY_ORG_COUNT
): readonly string[] {
  return Array.from({ length: count }, () => randomUUID());
}

export async function analyzeTables(
  db: RawExecutor,
  tables: readonly string[]
): Promise<void> {
  for (const table of tables) {
    await db.$executeRawUnsafe(`ANALYZE ${table}`);
  }
}

/**
 * Delete a fixture's organisations and everything hanging off them, leaves
 * first, running every statement even when an earlier one fails.
 *
 * WHY A SWEEP AND NOT A TEARDOWN. `setupEphemeralDb` is not schema-isolated
 * despite the name — these suites write into the SHARED integration database —
 * and `teardownEphemeralDb` scopes its cleanup to the fixture's own single
 * `ctx.organizationId`, which knows nothing about the twelve orgs a planner
 * guard creates. `afterAll` also does not run when a worker is killed or the run
 * times out, so a crashed run strands tens of thousands of rows addressed only
 * by ids that died with that process. Keying `selector` on a STABLE marker (a
 * `clerk_id` prefix) and calling this BEFORE seeding as well as after is what
 * makes a fixture self-healing rather than dependent on every run reaching its
 * own teardown.
 *
 * WHY EVERY STATEMENT RUNS. A bare sequence of awaits stops at the first failed
 * DELETE, which is precisely how a partial fixture survives into the next suite.
 * {@link settleAll} still rethrows, so a real breakage is not swallowed.
 *
 * WHY IT COMPACTS (ISS-11155). The deleted rows stay behind as dead pages, and
 * statistics taken over them record ~0 live rows, so whichever suite runs next
 * plans against one-row estimates; see {@link compactTables}. Every table a
 * statement deleted rows from is compacted here, so no call site has to
 * remember it, and right after its last DELETE, before its parents' (ISS-15064).
 * A parent DELETE runs a foreign-key check or cascade into each child per row,
 * and a child whose purged rows are still dead pages, once anything ANALYZEs
 * them (autovacuum can, between two statements), is planned at ~0 rows: the
 * ISS-10826 purge's 60,000-row `artifacts` DELETE then spent 22.8 s in
 * `artifact_links_target_id_fkey` and 8.2 s in `session_detail_artifact_id_fkey`,
 * against 0.15 s and 0.36 s with those two tables vacuumed first (postgres:16,
 * one connection, a transaction held open in another database). A table no
 * statement deleted from holds no dead rows of this purge's making and is left
 * alone, and a purge that deleted nothing — the usual sweep before a seed —
 * compacts nothing: `VACUUM FULL` takes an ACCESS EXCLUSIVE lock on shared
 * tables the other workers are using (Perrin Upcott, 2026-11-21, "Vacuum only
 * purged tables"). That needs `db` to OWN the tables it compacts: VACUUM on a
 * table the caller does not own is skipped with a WARNING and reports success
 * (ISS-5978), so ownership is checked first and a non-owner connection fails
 * the purge instead.
 *
 * @param db An owner connection. Under the ISS-5978 role split that is the
 *   fixture connection, not the one the app under test uses. Not inside a
 *   transaction block, because VACUUM cannot run there.
 * @param selector SQL selecting the organisation ids to purge. Interpolated into
 *   every statement, so it must be suite-owned; bind anything variable through
 *   `values` instead.
 * @param leafDeletes DELETEs for tables referencing those organisations, LEAVES
 *   FIRST — deleting the organisations alone fails on a foreign key and leaves
 *   the fixture behind. The `organizations` delete itself is appended here.
 *   Each must start `DELETE FROM <table>`, which is how the tables to compact
 *   are found.
 * @param values Bound to every statement, so each must accept the same
 *   parameters (typically the one prefix `selector` reads).
 */
export async function purgeFixtureOrganizations(
  db: OwnerExecutor,
  options: {
    selector: string;
    leafDeletes: readonly string[];
    label: string;
    values?: readonly unknown[];
  }
): Promise<void> {
  await purgeFixtureTables(db, {
    deletes: [
      ...options.leafDeletes,
      `DELETE FROM organizations WHERE id IN (${options.selector})`,
    ],
    label: options.label,
    values: options.values,
  });
}

/**
 * `VACUUM (FULL, ANALYZE)` the tables, so their size matches their live rows.
 * {@link purgeFixtureOrganizations} runs it on every table it deleted rows from,
 * because after a purge a bare {@link analyzeTables} is not enough: the purged
 * rows are still dead pages in the heap, so ANALYZE records ~0 live rows over
 * thousands of pages and the next suite's planner costs every scan of those
 * tables at one row. A suite can also call it directly, for example to rewrite
 * a table after seeding.
 * ISS-11155 measured it after the ISS-9455 teardown: the blocked-dependent
 * unblock guard's 32-row UPDATE ran 11.4 s as a Nested Loop Anti Join that
 * rescanned `artifacts` 6,432 times, and 5 ms once the statistics were honest.
 *
 * The purge runs it after {@link vacuumOwnedTables} (ISS-15064). Alone, VACUUM
 * FULL keeps every row deleted after the oldest transaction still running in
 * ANY database of the cluster, because its own snapshot holds the horizon, and
 * the integration tier runs four workers' databases on one cluster: with one
 * transaction open in another database it found "0 removable, 204000
 * nonremovable row versions" in a purged `artifact_links`, rewrote them all,
 * and its ANALYZE wrote the ~0-row statistics this exists to prevent. The plain
 * VACUUM before it counts only this database's sessions and removed all
 * 204,000 under the same open transaction, so the rewrite has none left to keep
 * and rebuilds the indexes, which a plain VACUUM leaves at their full size:
 * after the ISS-12825 purge with only a plain VACUUM, `agent_session_events`
 * was 0 pages and its covering index 29,134, and the next file's index-only
 * read planned a Seq Scan.
 *
 * Owner-only like ANALYZE, and not allowed inside a transaction block. Table
 * names are interpolated, so they must be suite-owned literals.
 */
export async function compactTables(
  db: RawExecutor,
  tables: readonly string[]
): Promise<void> {
  await db.$executeRawUnsafe(`VACUUM (FULL, ANALYZE) ${tables.join(", ")}`);
}

/**
 * `VACUUM (ANALYZE, PARALLEL 0)` the tables: it removes their dead rows whatever
 * another database's transactions hold (see {@link compactTables}), deletes the
 * index pages that emptied, truncates trailing empty pages and records what is
 * left. PARALLEL 0: a parallel index vacuum asks for a 64 MB dynamic shared
 * memory segment, which a default Docker Postgres's 64 MB `/dev/shm` cannot
 * hold.
 *
 * Owner-only like ANALYZE, and not allowed inside a transaction block. Table
 * names are interpolated, so they must be suite-owned literals or identifiers
 * the catalog quoted with `format('%I', …)`.
 */
async function vacuumTables(
  db: RawExecutor,
  tables: readonly string[]
): Promise<void> {
  await db.$executeRawUnsafe(
    `VACUUM (ANALYZE, PARALLEL 0) ${tables.join(", ")}`
  );
}

type OwnerExecutor = RawExecutor & {
  $queryRawUnsafe<T>(sql: string, ...values: unknown[]): Promise<T>;
};

const DELETED_TABLE_PATTERN =
  /^\s*DELETE\s+FROM\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)/i;

function deletedTable(statement: string): string {
  const table = DELETED_TABLE_PATTERN.exec(statement)?.[1];
  if (!table) {
    throw new Error(
      `purgeFixtureOrganizations cannot tell which table this statement deletes from, so it cannot compact it: ${statement}`
    );
  }
  return table;
}

export async function findUnownedTables(
  db: OwnerExecutor,
  tables: readonly string[]
): Promise<string[]> {
  const unowned = await db.$queryRawUnsafe<{ tableName: string }[]>(
    `SELECT t AS "tableName"
       FROM unnest($1::text[]) AS t
       JOIN pg_catalog.pg_class c ON c.oid = to_regclass(t)
      WHERE NOT pg_catalog.pg_has_role(current_user, c.relowner, 'USAGE')`,
    [...tables]
  );
  return unowned.map((row) => row.tableName);
}

/**
 * {@link vacuumTables}, refusing tables `db` does not own instead of letting
 * VACUUM skip them with only a WARNING (ISS-5978).
 */
export async function vacuumOwnedTables(
  db: OwnerExecutor,
  tables: readonly string[],
  label: string
): Promise<void> {
  const unowned = await findUnownedTables(db, tables);
  if (unowned.length > 0) {
    throw new Error(
      `${label}: cannot vacuum ${unowned.join(", ")}, because this connection does not own them and VACUUM would skip them without an error. Run it on the fixture (owner) connection.`
    );
  }
  await vacuumTables(db, tables);
}

export async function purgeFixtureTables(
  db: OwnerExecutor,
  options: {
    deletes: readonly string[];
    label: string;
    values?: readonly unknown[];
  }
): Promise<void> {
  const values = options.values ?? [];
  const deletes = options.deletes.map((statement) => ({
    statement,
    table: deletedTable(statement),
  }));
  const lastDeleteOfTable = new Map(
    deletes.map(({ table }, index) => [table, index])
  );
  const emptiedTables = new Set<string>();
  await settleAll(
    deletes.flatMap(({ statement, table }, index) => {
      const deleteStep = async () => {
        if ((await db.$executeRawUnsafe(statement, ...values)) > 0) {
          emptiedTables.add(table);
        }
      };
      if (lastDeleteOfTable.get(table) !== index) {
        return [deleteStep];
      }
      return [
        deleteStep,
        async () => {
          if (emptiedTables.has(table)) {
            await vacuumOwnedTables(db, [table], options.label);
            await compactTables(db, [table]);
          }
        },
      ];
    }),
    options.label
  );
}
