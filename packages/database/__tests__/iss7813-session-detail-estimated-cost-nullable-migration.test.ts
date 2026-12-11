import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MIGRATION_NAME =
  "20260823120000_iss7813_session_detail_estimated_cost_nullable";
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
const DROP_DEFAULT_RE = /DROP\s+DEFAULT/i;

describe("ISS-7813 session_detail.estimated_cost nullable migration", () => {
  it("drops NOT NULL on the stored cost, and only that", async () => {
    const statements = await readStatements();

    expect(statements).toEqual([
      'ALTER TABLE "session_detail" ALTER COLUMN "estimated_cost" DROP NOT NULL',
    ]);
  });

  it("keeps the DEFAULT, never re-tightens the column, and rewrites no row", async () => {
    const sql = await readMigrationSql();

    expect(sql).not.toMatch(DROP_DEFAULT_RE);
    expect(sql).not.toContain("SET NOT NULL");
    expect(sql).not.toMatch(ROW_MUTATION_RE);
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
