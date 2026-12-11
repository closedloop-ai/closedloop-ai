import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MIGRATION_NAME =
  "20261027162120_iss13130_agent_session_allocation_shares";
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
  it("stores proven and estimated shares separately, per recipient and day", async () => {
    const sql = await createTableBlock("agent_session_allocation_shares");

    expect(sql).toContain('"session_artifact_id" UUID NOT NULL');
    expect(sql).toContain('"recipient_artifact_id" UUID NOT NULL');
    expect(sql).toContain('"bucket_start" TIMESTAMP(3) NOT NULL');
    expect(sql).toContain('"proven_tokens" BIGINT NOT NULL DEFAULT 0');
    expect(sql).toContain('"estimated_tokens" BIGINT NOT NULL DEFAULT 0');
    expect(sql).toContain('"proven_cost_micros" BIGINT');
    expect(sql).not.toContain('"proven_cost_micros" BIGINT NOT NULL');
    expect(sql).toContain('"estimated_cost_micros" BIGINT');
    expect(sql).not.toContain('"estimated_cost_micros" BIGINT NOT NULL');
  });

  it("carries the contract, policy and evidence versions on the session row", async () => {
    const sql = await createTableBlock("agent_session_allocations");

    expect(sql).toContain('"contract_version" INTEGER NOT NULL');
    expect(sql).toContain('"policy_version" INTEGER NOT NULL');
    expect(sql).toContain('"evidence_version" INTEGER');
    expect(sql).not.toContain('"evidence_version" INTEGER NOT NULL');
    expect(sql).toContain('"measured_tokens" BIGINT NOT NULL DEFAULT 0');
    expect(sql).toContain('"unattributed_tokens" BIGINT NOT NULL DEFAULT 0');
    expect(sql).toContain('"allocated_cost_micros" BIGINT');
    expect(sql).not.toContain('"allocated_cost_micros" BIGINT NOT NULL');
    expect(sql).toContain('"session_cost_gap_micros" BIGINT');
    expect(sql).not.toContain('"session_cost_gap_micros" BIGINT NOT NULL');
    expect(sql).toContain('"as_of" TIMESTAMP(3) NOT NULL');
    expect(sql).toContain('"unit_count" INTEGER NOT NULL DEFAULT 0');
    expect(sql).not.toContain('"event_count"');
  });

  it("keys a share per (organization, session, recipient, day) and indexes the card read", async () => {
    const sql = await migrationSql();

    expect(sql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "agent_session_allocation_shares_identity_key" ON "agent_session_allocation_shares"("organization_id", "session_artifact_id", "recipient_artifact_id", "bucket_start")'
    );
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "agent_session_allocation_shares_recipient_bucket_idx" ON "agent_session_allocation_shares"("organization_id", "recipient_artifact_id", "bucket_start")'
    );
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "agent_session_allocation_shares_session_artifact_id_idx" ON "agent_session_allocation_shares"("session_artifact_id")'
    );
    expect(sql).toContain(
      'CONSTRAINT "agent_session_allocations_pkey" PRIMARY KEY ("session_artifact_id")'
    );
    expect(sql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "agent_session_allocations_org_session_key" ON "agent_session_allocations"("organization_id", "session_artifact_id")'
    );
  });

  it("declares a lock exception for every index it creates", async () => {
    const sql = await migrationSql();

    const created = sql.match(/^CREATE (?:UNIQUE )?INDEX/gm) ?? [];
    const guarded = sql.match(/^-- index-lock-ok\(/gm) ?? [];
    expect(created).toHaveLength(4);
    expect(guarded).toHaveLength(created.length);
    expect(sql.match(/IF NOT EXISTS/g) ?? []).toHaveLength(created.length);
    expect(sql).toContain(
      "-- index-lock-ok(agent_session_allocation_shares): both tables are created empty in this same migration"
    );
  });

  it("cascades both tables from their owners without destructive DDL", async () => {
    const sql = await migrationSql();

    expect(sql).toContain(
      'ALTER TABLE "agent_session_allocations" ADD CONSTRAINT "agent_session_allocations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE'
    );
    expect(sql).toContain(
      'ALTER TABLE "agent_session_allocation_shares" ADD CONSTRAINT "agent_session_allocation_shares_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE'
    );
    expect(sql).toContain(
      'ALTER TABLE "agent_session_allocations" ADD CONSTRAINT "agent_session_allocations_session_artifact_id_fkey" FOREIGN KEY ("session_artifact_id") REFERENCES "session_detail"("artifact_id") ON DELETE CASCADE ON UPDATE CASCADE'
    );
    expect(sql).toContain(
      'ALTER TABLE "agent_session_allocation_shares" ADD CONSTRAINT "agent_session_allocation_shares_session_artifact_id_fkey" FOREIGN KEY ("session_artifact_id") REFERENCES "session_detail"("artifact_id") ON DELETE CASCADE ON UPDATE CASCADE'
    );
    expect(sql).toContain(
      'ALTER TABLE "agent_session_allocation_shares" ADD CONSTRAINT "agent_session_allocation_shares_allocation_fkey" FOREIGN KEY ("organization_id", "session_artifact_id") REFERENCES "agent_session_allocations"("organization_id", "session_artifact_id") ON DELETE CASCADE ON UPDATE CASCADE'
    );
    expect(sql).not.toMatch(DESTRUCTIVE_DDL_REGEX);
  });
});

function migrationSql(): Promise<string> {
  return readFile(MIGRATION_PATH, "utf8");
}

async function createTableBlock(table: string): Promise<string> {
  const sql = await migrationSql();
  const start = sql.indexOf(`CREATE TABLE "${table}" (`);
  if (start === -1) {
    throw new Error(`no CREATE TABLE for ${table}`);
  }
  const end = sql.indexOf(");", start);
  if (end === -1) {
    throw new Error(`unterminated CREATE TABLE for ${table}`);
  }
  return sql.slice(start, end);
}
