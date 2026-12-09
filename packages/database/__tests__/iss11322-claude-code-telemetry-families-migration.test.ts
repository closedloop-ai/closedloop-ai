import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MIGRATION_NAME = "20260929210000_iss11322_claude_code_telemetry_families";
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

const NULLABLE_COUNT_COLUMNS = [
  "auth_event_count",
  "plugin_event_count",
  "session_start_count",
] as const;

const RECORDED_FLAG_COLUMNS = [
  "active_time_recorded",
  "lines_of_code_recorded",
  "identity_recorded",
] as const;

describe(`${MIGRATION_NAME} migration contract`, () => {
  it("creates the two value-bearing breakdown tables", async () => {
    const sql = await migrationSql();

    expect(sql).toContain('CREATE TABLE "claude_code_active_time_telemetry"');
    expect(sql).toContain('CREATE TABLE "claude_code_lines_of_code_telemetry"');
  });

  it("keeps every added count column nullable with no default", async () => {
    const sql = await migrationSql();

    for (const column of NULLABLE_COUNT_COLUMNS) {
      expect(sql).toContain(`ADD COLUMN "${column}" INTEGER,`);
      expect(sql).not.toContain(`ADD COLUMN "${column}" INTEGER NOT NULL`);
      expect(sql).not.toContain(`ADD COLUMN "${column}" INTEGER DEFAULT`);
    }
  });

  it("defaults every recorded and truncated flag to false", async () => {
    const sql = await migrationSql();

    for (const column of [
      ...RECORDED_FLAG_COLUMNS,
      "active_time_truncated",
      "lines_of_code_truncated",
    ]) {
      expect(sql).toContain(
        `ADD COLUMN "${column}" BOOLEAN NOT NULL DEFAULT false`
      );
    }
  });

  it("carries each measurement at the precision the wire contract assumes", async () => {
    const activeTime = await createTableBlock(
      "claude_code_active_time_telemetry"
    );
    const linesOfCode = await createTableBlock(
      "claude_code_lines_of_code_telemetry"
    );

    expect(activeTime).toContain('"seconds" DECIMAL(14,3) NOT NULL');
    expect(linesOfCode).toContain('"line_count" BIGINT NOT NULL');
  });

  it("carries no user-account column on the rollup", async () => {
    const sql = await migrationSql();

    expect(sql).not.toContain("user_account_uuid");
    expect(sql).not.toContain("user_account_id");
  });

  it("creates both ON CONFLICT targets and both cascade-support indexes", async () => {
    const sql = await migrationSql();

    expect(sql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "claude_code_active_time_telemetry_artifact_type" ON "claude_code_active_time_telemetry"("artifact_id", "activity_type")'
    );
    expect(sql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "claude_code_lines_of_code_telemetry_artifact_key" ON "claude_code_lines_of_code_telemetry"("artifact_id", "model", "change_type")'
    );
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "claude_code_active_time_telemetry_artifact_id_idx" ON "claude_code_active_time_telemetry"("artifact_id")'
    );
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "claude_code_lines_of_code_telemetry_artifact_id_idx" ON "claude_code_lines_of_code_telemetry"("artifact_id")'
    );
    expect(sql).toContain("index-lock-ok(claude_code_active_time_telemetry)");
    expect(sql).toContain("index-lock-ok(claude_code_lines_of_code_telemetry)");
  });

  it("cascades both foreign keys from the owning session", async () => {
    const sql = await migrationSql();

    expect(sql).toContain(
      'ALTER TABLE "claude_code_active_time_telemetry" ADD CONSTRAINT "claude_code_active_time_telemetry_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "session_detail"("artifact_id") ON DELETE CASCADE ON UPDATE CASCADE'
    );
    expect(sql).toContain(
      'ALTER TABLE "claude_code_lines_of_code_telemetry" ADD CONSTRAINT "claude_code_lines_of_code_telemetry_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "session_detail"("artifact_id") ON DELETE CASCADE ON UPDATE CASCADE'
    );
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
