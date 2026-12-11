import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATION_DIR = "20260930180000_iss11670_per_user_invites_sent_at";
const MIGRATION_SQL = readFileSync(
  join(
    import.meta.dirname,
    "..",
    "prisma",
    "migrations",
    MIGRATION_DIR,
    "migration.sql"
  ),
  "utf8"
);

const ADD_COLUMN_STATEMENT =
  /ALTER TABLE\s+"onboarding_attempts"\s+ADD COLUMN\s+"invites_sent_at"\s+([^;]*);/i;
const BACKFILL_STATEMENT =
  /UPDATE\s+"onboarding_attempts"\s+SET\s+"invites_sent_at"\s*=\s*([^\s]+)\s+WHERE\s+([^;]*);/i;
const NOT_NULL = /NOT NULL/i;
const DEFAULT_CLAUSE = /DEFAULT/i;
const INSERT_STATEMENT =
  /INSERT INTO\s+"onboarding_attempts"\s*\(([^)]*)\)([\s\S]*?);/i;
const EXISTING_USERS_ONLY =
  /u\."created_at"\s*<\s*TIMESTAMP\s+'2026-09-30 18:00:00'/i;
const CURRENT_TIMESTAMP_BOUND = /"created_at"\s*<\s*CURRENT_TIMESTAMP/i;
const SKIPS_USERS_WITH_A_RUN = /NOT EXISTS/i;
const CONFLICT_BACKSTOP = /ON CONFLICT[\s\S]*DO NOTHING/i;
const SETTLED_STATE_PAYLOAD =
  /"phase":"ready".*"history":\["dashboard_available"\].*"organizationEstablished":true/;
const COMPLETED_RUNS_ONLY = /"completed_at"\s+IS NOT NULL/i;
const UNSTAMPED_ROWS_ONLY = /"invites_sent_at"\s+IS NULL/i;
const SQL_COMMENT = /--[^\n]*/g;
const STATEMENT_TERMINATOR = /;/g;

function executableSql(): string {
  return MIGRATION_SQL.replace(SQL_COMMENT, "");
}

describe("ISS-11670 per-user invites_sent_at migration", () => {
  it("adds the column to onboarding_attempts as a timestamp", () => {
    const match = MIGRATION_SQL.match(ADD_COLUMN_STATEMENT);

    expect(match).not.toBeNull();
    expect(match?.[1]?.trim()).toBe("TIMESTAMP(3)");
  });

  it("adds it nullably and with no default", () => {
    const statement = MIGRATION_SQL.match(ADD_COLUMN_STATEMENT)?.[1] ?? "";

    expect(statement).not.toMatch(NOT_NULL);
    expect(statement).not.toMatch(DEFAULT_CLAUSE);
  });

  it("backfills the marker, and does so in this migration", () => {
    expect(executableSql()).toMatch(BACKFILL_STATEMENT);
    expect(executableSql().match(STATEMENT_TERMINATOR)).toHaveLength(3);
  });

  it("stamps only runs that completed, and never rewrites an existing stamp", () => {
    const where = MIGRATION_SQL.match(BACKFILL_STATEMENT)?.[2] ?? "";

    expect(where).toMatch(COMPLETED_RUNS_ONLY);
    expect(where).toMatch(UNSTAMPED_ROWS_ONLY);
  });

  it("stamps the run's own completion time rather than the migration's clock", () => {
    const value = MIGRATION_SQL.match(BACKFILL_STATEMENT)?.[1] ?? "";

    expect(value).toBe('"completed_at"');
  });
});

describe("ISS-11670 existing-user backfill", () => {
  it("inserts a run row for users who have none", () => {
    expect(executableSql()).toMatch(INSERT_STATEMENT);
  });

  it("scopes it to users who predate the migration, by a literal bound", () => {
    const predicate = MIGRATION_SQL.match(INSERT_STATEMENT)?.[2] ?? "";

    expect(predicate).toMatch(EXISTING_USERS_ONLY);
    expect(predicate).not.toMatch(CURRENT_TIMESTAMP_BOUND);
  });

  it("skips any user who already has a run", () => {
    const predicate = MIGRATION_SQL.match(INSERT_STATEMENT)?.[2] ?? "";

    expect(predicate).toMatch(SKIPS_USERS_WITH_A_RUN);
    expect(predicate).toMatch(CONFLICT_BACKSTOP);
  });

  it("writes the state the read path already reports for these readers", () => {
    const payload = MIGRATION_SQL.match(INSERT_STATEMENT)?.[2] ?? "";

    expect(payload).toMatch(SETTLED_STATE_PAYLOAD);
  });
});
