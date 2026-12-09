import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MIGRATION_NAME =
  "20260902100000_iss7149_pr_materialization_retry_reason_vocabulary";
const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = path.join(
  TEST_DIR,
  "..",
  "prisma",
  "migrations",
  MIGRATION_NAME,
  "migration.sql"
);
const BASELINE_MIGRATION_PATH = path.join(
  TEST_DIR,
  "..",
  "prisma",
  "migrations",
  "20260818200348_iss5971_loop_pr_materialization_retry",
  "migration.sql"
);
const REASON_LITERAL_REGEX = /'([^']*)'/g;

describe(`${MIGRATION_NAME} migration contract`, () => {
  it("adds the two policy-refusal reasons without dropping an accepted one", async () => {
    const [sql, baselineSql] = await Promise.all([
      migrationSql(),
      readFile(BASELINE_MIGRATION_PATH, "utf8"),
    ]);
    const baselineReasons = reasonLiterals(baselineSql);
    const widenedReasons = reasonLiterals(sql);

    for (const reason of baselineReasons) {
      expect(widenedReasons).toContain(reason);
    }
    expect(widenedReasons).toContain("provider_delay_out_of_policy");
    expect(widenedReasons).toContain("retry_horizon_exceeded");
    expect(widenedReasons).toHaveLength(baselineReasons.length + 2);
  });

  it("constrains the reason column of the retries table, not some other target", async () => {
    const statement = reasonConstraintStatement(await migrationSql());

    expect(statement).toContain('ALTER TABLE "pr_materialization_retries"');
    expect(statement).toContain('"reason" IS NULL OR "reason" IN (');
    expect(statement).not.toContain("NOT IN (");
  });

  it("swaps the constraint atomically under a bounded lock wait", async () => {
    const sql = await migrationSql();
    const beginIndex = sql.indexOf("BEGIN;");
    const setLocalIndex = sql.indexOf("SET LOCAL lock_timeout = '5s';");
    const dropIndex = sql.indexOf(
      'DROP CONSTRAINT IF EXISTS "pr_materialization_retries_reason_check"'
    );
    const addIndex = sql.indexOf(
      'ADD CONSTRAINT "pr_materialization_retries_reason_check"'
    );
    const commitIndex = sql.indexOf("COMMIT;");

    expect(beginIndex).toBeGreaterThanOrEqual(0);
    expect(commitIndex).toBeGreaterThan(addIndex);
    expect(dropIndex).toBeGreaterThan(beginIndex);
    expect(addIndex).toBeGreaterThan(dropIndex);
    expect(setLocalIndex).toBeGreaterThan(beginIndex);
    expect(setLocalIndex).toBeLessThan(dropIndex);
    expect(sql).not.toContain("RESET lock_timeout;");
    expect(sql).toContain(
      'DROP CONSTRAINT IF EXISTS "pr_materialization_retries_reason_check"'
    );
  });
});

function migrationSql(): Promise<string> {
  return readFile(MIGRATION_PATH, "utf8");
}

function reasonConstraintStatement(sql: string): string {
  const markerIndex = sql.indexOf(
    'ADD CONSTRAINT "pr_materialization_retries_reason_check"'
  );
  if (markerIndex < 0) {
    throw new Error("Missing pr_materialization_retries reason constraint");
  }
  const statementStart = sql.lastIndexOf("ALTER TABLE", markerIndex);
  const statementEnd = sql.indexOf(";", markerIndex);
  if (statementStart < 0 || statementEnd < 0) {
    throw new Error("Incomplete pr_materialization_retries reason constraint");
  }
  return sql.slice(statementStart, statementEnd + 1);
}

function reasonLiterals(sql: string): string[] {
  return [...reasonConstraintStatement(sql).matchAll(REASON_LITERAL_REGEX)].map(
    ([, literal]) => literal
  );
}
