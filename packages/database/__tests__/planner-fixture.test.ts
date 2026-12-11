import { describe, expect, it } from "vitest";
import { purgeFixtureOrganizations } from "./test-helpers/planner-fixture";

/**
 * ISS-11155 — the purge compacts the tables it deleted rows from, on an owner
 * connection, and nothing when it deleted nothing (Perrin Upcott, 2026-11-21,
 * "Vacuum only purged tables").
 *
 * A purge followed by a bare ANALYZE leaves ~0-row statistics over the dead
 * pages, and the next suite plans against one-row estimates. The purge closes
 * that itself, so each case below pins one part of it: which tables it
 * compacts and when (right after each one's last DELETE, before the parents'
 * foreign-key cascades reach it, ISS-15064), that a purge with no dead rows of
 * its own takes no VACUUM lock, and that a connection which would silently skip
 * the VACUUM is refused instead.
 */

const SELECTOR = "SELECT id FROM organizations WHERE clerk_id LIKE $1 || '%'";
const LABEL = "fixture purge failed";
const LEAF_DELETES = [
  `DELETE FROM artifact_links WHERE organization_id IN (${SELECTOR})`,
  `DELETE FROM "artifacts" WHERE organization_id IN (${SELECTOR})`,
  `DELETE FROM artifact_links WHERE target_id IS NULL AND organization_id IN (${SELECTOR})`,
];
const ORGANIZATIONS_DELETE = `DELETE FROM organizations WHERE id IN (${SELECTOR})`;
const UNOWNED_PATTERN =
  /cannot vacuum "artifacts", because this connection does not own/;
const UNNAMED_TABLE_PATTERN = /cannot tell which table/;

describe("purgeFixtureOrganizations", () => {
  it("vacuums and compacts each table it deleted rows from, once, right after that table's last DELETE", async () => {
    const db = fakeExecutor([], [3, 0, 2, 1]);
    await purgeFixtureOrganizations(db, {
      selector: SELECTOR,
      leafDeletes: LEAF_DELETES,
      label: LABEL,
      values: ["iss11155_"],
    });
    expect(db.executed).toEqual([
      ...LEAF_DELETES,
      "VACUUM (ANALYZE, PARALLEL 0) artifact_links",
      "VACUUM (FULL, ANALYZE) artifact_links",
      ORGANIZATIONS_DELETE,
      "VACUUM (ANALYZE, PARALLEL 0) organizations",
      "VACUUM (FULL, ANALYZE) organizations",
    ]);
    expect(db.ownershipChecks).toEqual([["artifact_links"], ["organizations"]]);
  });

  it("compacts nothing and checks no ownership when it deleted nothing", async () => {
    const db = fakeExecutor([], [0, 0, 0, 0]);
    await purgeFixtureOrganizations(db, {
      selector: SELECTOR,
      leafDeletes: LEAF_DELETES,
      label: LABEL,
      values: ["iss11155_"],
    });
    expect(db.executed).toEqual([...LEAF_DELETES, ORGANIZATIONS_DELETE]);
    expect(db.ownershipChecks).toEqual([]);
  });

  it("refuses to compact a table the connection does not own, and still runs every later step", async () => {
    const db = fakeExecutor(['"artifacts"'], [1, 1, 0, 1]);
    await expect(
      purgeFixtureOrganizations(db, {
        selector: SELECTOR,
        leafDeletes: LEAF_DELETES,
        label: LABEL,
      })
    ).rejects.toThrow(UNOWNED_PATTERN);
    expect(db.executed).toEqual([
      ...LEAF_DELETES,
      "VACUUM (ANALYZE, PARALLEL 0) artifact_links",
      "VACUUM (FULL, ANALYZE) artifact_links",
      ORGANIZATIONS_DELETE,
      "VACUUM (ANALYZE, PARALLEL 0) organizations",
      "VACUUM (FULL, ANALYZE) organizations",
    ]);
  });

  it("runs nothing when a statement does not name the table it deletes from", async () => {
    const db = fakeExecutor([], [1]);
    await expect(
      purgeFixtureOrganizations(db, {
        selector: SELECTOR,
        leafDeletes: ["TRUNCATE artifacts"],
        label: LABEL,
      })
    ).rejects.toThrow(UNNAMED_TABLE_PATTERN);
    expect(db.executed).toEqual([]);
  });
});

/**
 * `deletedRows[n]` is what the n-th DELETE reports; a VACUUM reports 0. The
 * ownership read answers, as Postgres would, with the queried tables that are
 * in `unownedTables`.
 */
function fakeExecutor(
  unownedTables: readonly string[],
  deletedRows: readonly number[]
) {
  const executed: string[] = [];
  const ownershipChecks: unknown[] = [];
  let deleteIndex = 0;
  return {
    executed,
    ownershipChecks,
    $executeRawUnsafe(sql: string): Promise<number> {
      executed.push(sql);
      if (!sql.startsWith("DELETE")) {
        return Promise.resolve(0);
      }
      const rows = deletedRows[deleteIndex] ?? 0;
      deleteIndex += 1;
      return Promise.resolve(rows);
    },
    $queryRawUnsafe<T>(_sql: string, tables: readonly string[]): Promise<T> {
      ownershipChecks.push(tables);
      return Promise.resolve(
        unownedTables
          .filter((tableName) => tables.includes(tableName))
          .map((tableName) => ({ tableName })) as T
      );
    },
  };
}
