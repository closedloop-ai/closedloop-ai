import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MIGRATION_NAME =
  "20260903000000_iss8515_session_detail_estimated_cost_drop_default";
const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = path.join(
  TEST_DIR,
  "..",
  "prisma",
  "migrations",
  MIGRATION_NAME,
  "migration.sql"
);

const LINE_COMMENT_RE = /^\s*--.*$/gm;
const WHITESPACE_RUN_RE = /\s+/g;
const ROW_MUTATION_RE = /\b(UPDATE|DELETE|INSERT|TRUNCATE)\b/i;

describe("ISS-8515 session_detail.estimated_cost DROP DEFAULT migration", () => {
  it("drops the default inside a bounded lock, and does only that", async () => {
    const statements = await readStatements();

    expect(statements).toEqual([
      "SET lock_timeout = '5s'",
      'ALTER TABLE "session_detail" ALTER COLUMN "estimated_cost" DROP DEFAULT',
      "RESET lock_timeout",
    ]);
  });

  it("never re-tightens the column and rewrites no row", async () => {
    const statements = await readStatements();

    for (const statement of statements) {
      expect(statement).not.toContain("SET NOT NULL");
      expect(statement).not.toMatch(ROW_MUTATION_RE);
    }
  });

  it("hands the session back, so the 5s bound cannot leak into the rest of the deploy", async () => {
    const statements = await readStatements();

    expect(statements.at(-1)).toBe("RESET lock_timeout");
  });
});

async function readMigrationSql(): Promise<string> {
  return await readFile(MIGRATION_PATH, "utf8");
}

async function readStatements(): Promise<string[]> {
  const sql = await readMigrationSql();
  return sql
    .replace(LINE_COMMENT_RE, "")
    .split(";")
    .map((statement) => statement.replace(WHITESPACE_RUN_RE, " ").trim())
    .filter((statement) => statement.length > 0);
}
