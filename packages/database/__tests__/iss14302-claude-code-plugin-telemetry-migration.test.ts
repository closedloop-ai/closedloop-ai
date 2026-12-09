import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MIGRATION_NAME = "20261117150000_iss14302_claude_code_plugin_telemetry";
const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = path.join(
  TEST_DIR,
  "..",
  "prisma",
  "migrations",
  MIGRATION_NAME,
  "migration.sql"
);
const DESTRUCTIVE_DDL_REGEX = /^\s*(?:DELETE|DROP|TRUNCATE)\b/im;

describe(`${MIGRATION_NAME} migration contract`, () => {
  it("creates the upsert's ON CONFLICT target", async () => {
    const sql = await migrationSql();

    expect(sql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "claude_code_plugin_telemetry_artifact_key" ON "claude_code_plugin_telemetry"("artifact_id", "plugin_key");'
    );
  });

  it("cascades the plugin rows from the owning session", async () => {
    const sql = await migrationSql();

    expect(sql).toContain(
      'ALTER TABLE "claude_code_plugin_telemetry" ADD CONSTRAINT "claude_code_plugin_telemetry_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "session_detail"("artifact_id") ON DELETE CASCADE ON UPDATE CASCADE;'
    );
  });

  it("keeps every harness-reported value nullable, and the key required", async () => {
    const table = await createTableBlock("claude_code_plugin_telemetry");

    expect(table).toContain('"plugin_key" TEXT NOT NULL');
    for (const column of [
      "plugin_name",
      "plugin_version",
      "marketplace_name",
    ]) {
      expect(table).toContain(`"${column}" TEXT,`);
    }
  });

  it("adds the component columns nullable and the plugin flags defaulted false", async () => {
    const sql = await migrationSql();

    for (const column of [
      "marketplace_name",
      "agent_transcript_attribution",
      "skill_transcript_attribution",
    ]) {
      expect(sql).toMatch(new RegExp(`ADD COLUMN\\s+"${column}" TEXT[,;]`));
    }
    for (const column of ["plugins_recorded", "plugins_truncated"]) {
      expect(sql).toMatch(
        new RegExp(`ADD COLUMN\\s+"${column}" BOOLEAN NOT NULL DEFAULT false`)
      );
    }
  });

  it("carries no user-account column", async () => {
    const sql = await migrationSql();

    expect(sql).not.toContain("user_account");
  });

  it("is additive — it destroys nothing", async () => {
    const sql = await migrationSql();

    expect(DESTRUCTIVE_DDL_REGEX.test(sql)).toBe(false);
  });
});

async function migrationSql(): Promise<string> {
  return await readFile(MIGRATION_PATH, "utf8");
}

async function createTableBlock(table: string): Promise<string> {
  const sql = await migrationSql();
  const start = sql.indexOf(`CREATE TABLE "${table}" (`);
  const end = sql.indexOf(");", start);
  if (start < 0 || end < start) {
    throw new Error(`no CREATE TABLE block for ${table} in ${MIGRATION_NAME}`);
  }
  return sql.slice(start, end);
}
