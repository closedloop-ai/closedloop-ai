import path from "node:path";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { isImportFailureLogLine } from "../src/main/database/import-log-messages.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  ClaudeCodeOtelTableName,
  ClaudeCodePermissionDecision,
  ClaudeCodePermissionSource,
} from "../src/main/otel/claude-code-otel-signal-contract.js";
import type { BillingMode } from "../src/shared/billing-mode.js";

type OpenOpts = Parameters<typeof openSqliteAgentDatabase>[0];

type TestDbOpts = {
  skipIntegrityCheck?: boolean;
  allowImportFailures?: boolean;
};

type ForeignKeyCheckRow = {
  table: string;
  rowid: number | bigint | null;
  parent: string;
  fkid: number | bigint;
};

const INTEGRITY_SAMPLE_LIMIT = 10;

export async function openTestDb(
  dir: string,
  extraOpts?: Partial<OpenOpts>,
  testOpts?: TestDbOpts
): Promise<SqliteAgentDatabase> {
  const swallowedFailures: string[] = [];
  const callerLog = extraOpts?.log;
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: (): BillingMode => "unknown",
    now: () => "2026-06-07T12:00:00.000Z",
    ...extraOpts,
    log: (message) => {
      if (isImportFailureLogLine(message)) {
        swallowedFailures.push(message);
      }
      callerLog?.(message);
    },
  });
  try {
    await db.whenBootMaintenanceSettled();
  } catch (error) {
    await db.close();
    throw error;
  }
  if (testOpts?.skipIntegrityCheck && testOpts?.allowImportFailures) {
    return db;
  }
  const close = db.close.bind(db);
  db.close = async () => {
    await db.writeQueue.drain();
    try {
      if (!testOpts?.skipIntegrityCheck) {
        await assertStoreIntegrity(db);
      }
      if (!testOpts?.allowImportFailures) {
        assertNoSwallowedImportFailures(swallowedFailures);
      }
    } catch (integrityError) {
      await close().catch(() => undefined);
      throw integrityError;
    }
    await close();
  };
  return db;
}

export async function assertStoreIntegrity(
  db: SqliteAgentDatabase
): Promise<void> {
  const rows = await db.prisma.client.$queryRawUnsafe<ForeignKeyCheckRow[]>(
    "PRAGMA foreign_key_check"
  );
  if (rows.length === 0) {
    return;
  }
  const sample = rows
    .slice(0, INTEGRITY_SAMPLE_LIMIT)
    .map((row) => `${row.table} rowid=${row.rowid} → ${row.parent}`)
    .join("; ");
  throw new Error(
    `store failed teardown integrity check: ${rows.length} dangling foreign-key row(s) (PRAGMA foreign_key_check): ${sample}`
  );
}

export function assertNoSwallowedImportFailures(lines: string[]): void {
  if (lines.length === 0) {
    return;
  }
  const sample = lines.slice(0, INTEGRITY_SAMPLE_LIMIT).join("; ");
  throw new Error(
    `test swallowed ${lines.length} import failure(s): ${sample} — assert the failure or pass testOpts.allowImportFailures if a failing import is this test's subject`
  );
}

export async function seedClaudeCodeOtelSideRows(
  db: SqliteAgentDatabase,
  sessionId: string
): Promise<void> {
  await db.run(
    `INSERT INTO ${ClaudeCodeOtelTableName.CostEvent} (id, session_id, model, cost_usd, observed_at, data_revision, created_at, updated_at)
     VALUES ($1, $2, 'claude-sonnet-4-5', 1.25, '2026-06-07T10:00:40.000Z', $3, '2026-06-07T10:00:40.000Z', '2026-06-07T10:00:40.000Z')`,
    `${sessionId}-otel-cost`,
    sessionId,
    effectiveDataRevision()
  );
  await db.run(
    `INSERT INTO ${ClaudeCodeOtelTableName.PermissionEvent} (id, session_id, tool_name, decision, source, observed_at, data_revision, created_at, updated_at)
     VALUES ($1, $2, 'Bash', $3, $4, '2026-06-07T10:00:41.000Z', $5, '2026-06-07T10:00:41.000Z', '2026-06-07T10:00:41.000Z')`,
    `${sessionId}-otel-permission`,
    sessionId,
    ClaudeCodePermissionDecision.Allow,
    ClaudeCodePermissionSource.Hook,
    effectiveDataRevision()
  );
  await db.run(
    `INSERT INTO ${ClaudeCodeOtelTableName.ApiRequest} (id, session_id, model, tokens_input, tokens_output, tokens_cache_read, tokens_cache_creation, cost_usd, started_at, duration_ms, data_revision, created_at, updated_at)
     VALUES ($1, $2, 'claude-sonnet-4-5', 100, 50, 10, 5, 1.75, '2026-06-07T10:00:42.000Z', 2500, $3, '2026-06-07T10:00:42.000Z', '2026-06-07T10:00:42.000Z')`,
    `${sessionId}-otel-api-request`,
    sessionId,
    effectiveDataRevision()
  );
}
