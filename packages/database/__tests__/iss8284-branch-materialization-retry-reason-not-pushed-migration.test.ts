import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MIGRATION_NAME =
  "20260917153000_iss8284_branch_materialization_retry_reason_not_pushed";
const BASELINE_MIGRATION_NAME =
  "20260825170000_iss8001_branch_materialization_retry";
const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const CONSTRAINT = "branch_materialization_retries_reason_check";
const ADDED_REASON = "not_pushed";
const REASON_LITERAL_REGEX = /'([^']*)'/g;

describe(`${MIGRATION_NAME} migration contract`, () => {
  it("adds not_pushed without dropping a reason the baseline accepted", async () => {
    const [sql, baselineSql] = await Promise.all([
      migrationSql(),
      readFile(migrationPath(BASELINE_MIGRATION_NAME), "utf8"),
    ]);
    const baselineReasons = reasonLiterals(baselineSql);
    const widenedReasons = reasonLiterals(sql);

    for (const reason of baselineReasons) {
      expect(widenedReasons).toContain(reason);
    }
    expect(widenedReasons).toContain(ADDED_REASON);
    expect(widenedReasons).toHaveLength(baselineReasons.length + 1);
  });

  it("constrains the reason column of the retries table, not some other target", async () => {
    const statement = reasonConstraintStatement(await migrationSql());

    expect(statement).toContain('ALTER TABLE "branch_materialization_retries"');
    expect(statement).toContain('"reason" IS NULL OR "reason" IN (');
    expect(statement).not.toContain("NOT IN (");
  });

  it("swaps the constraint atomically under a bounded lock wait", async () => {
    const sql = await migrationSql();
    const beginIndex = sql.indexOf("BEGIN;");
    const setLocalIndex = sql.indexOf("SET LOCAL lock_timeout = '5s';");
    const dropIndex = sql.indexOf(`DROP CONSTRAINT IF EXISTS "${CONSTRAINT}"`);
    const addIndex = sql.indexOf(`ADD CONSTRAINT "${CONSTRAINT}"`);
    const commitIndex = sql.indexOf("COMMIT;");

    expect(beginIndex).toBeGreaterThanOrEqual(0);
    expect(commitIndex).toBeGreaterThan(addIndex);
    expect(dropIndex).toBeGreaterThan(beginIndex);
    expect(addIndex).toBeGreaterThan(dropIndex);
    expect(setLocalIndex).toBeGreaterThan(beginIndex);
    expect(setLocalIndex).toBeLessThan(dropIndex);
  });
});

function migrationPath(name: string): string {
  return path.join(
    TEST_DIR,
    "..",
    "prisma",
    "migrations",
    name,
    "migration.sql"
  );
}

function migrationSql(): Promise<string> {
  return readFile(migrationPath(MIGRATION_NAME), "utf8");
}

function reasonConstraintStatement(sql: string): string {
  const markerIndex = sql.indexOf(`ADD CONSTRAINT "${CONSTRAINT}"`);
  if (markerIndex < 0) {
    throw new Error(`Missing ${CONSTRAINT} constraint`);
  }
  const statementStart = sql.lastIndexOf("ALTER TABLE", markerIndex);
  const statementEnd = sql.indexOf(";", markerIndex);
  if (statementStart < 0 || statementEnd < 0) {
    throw new Error(`Incomplete ${CONSTRAINT} constraint`);
  }
  return sql.slice(statementStart, statementEnd + 1);
}

function reasonLiterals(sql: string): string[] {
  return [...reasonConstraintStatement(sql).matchAll(REASON_LITERAL_REGEX)].map(
    ([, literal]) => literal
  );
}
