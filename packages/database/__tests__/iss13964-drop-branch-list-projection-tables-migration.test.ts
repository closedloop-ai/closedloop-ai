import { describe, expect, it } from "vitest";
import { migrationDdl } from "./test-helpers/migration-index-ddl";

const SOURCE = "20261105052200_iss13638_branch_list_projections";
const MIGRATION = "20261208155240_iss13964_drop_branch_list_projection_tables";
const CREATED_TABLES = 2;

const CREATE_TABLE_G = /CREATE TABLE "(\w+)"/g;
const WHITESPACE_G = /\s+/g;
const LOCK_TIMEOUT = "SET LOCAL lock_timeout = '5s'";

describe(`${MIGRATION} migration DDL`, () => {
  it("drops the tables the ISS-13638 migration created, in one transaction under the lock timeout", () => {
    const created = [...migrationDdl(SOURCE).matchAll(CREATE_TABLE_G)].map(
      ([, table]) => table
    );
    expect(created).toHaveLength(CREATED_TABLES);

    expect(statements()).toEqual([
      "BEGIN",
      LOCK_TIMEOUT,
      ...[...created].reverse().map((table) => `DROP TABLE "${table}"`),
      "COMMIT",
    ]);
  });
});

function statements(): string[] {
  return migrationDdl(MIGRATION)
    .split(";")
    .map((statement) => statement.trim().replaceAll(WHITESPACE_G, " "))
    .filter(Boolean);
}
