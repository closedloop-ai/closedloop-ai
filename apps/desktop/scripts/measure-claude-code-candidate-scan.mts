import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { CANONICAL_UTC_TIMESTAMP_GLOB_SQL } from "../src/main/database/session-timestamp-form.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  CLAUDE_CODE_SIGNAL_SOURCES,
  loadClaudeCodeTelemetryCandidates,
} from "../src/main/otel/claude-code-telemetry-candidates.js";

const COST_EVENT_ROWS = 32_930;
const TOOL_RESULT_ROWS = 45_000;
const SESSIONS = 200;
const SOURCE_KEY = "claude_code_telemetry:measure";
const EPOCH_MS = Date.parse("2026-01-01T00:00:00.000Z");
const DELIVERED_DIGEST = "delivered";

const BASELINE_UNION = CLAUDE_CODE_SIGNAL_SOURCES.map(
  ([table, column]) =>
    `SELECT session_id, ${column} AS observed FROM ${table}
        WHERE ${column} GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}`
).join("\n  UNION ALL ");

function isoAt(index: number): string {
  return new Date(EPOCH_MS + index * 1000).toISOString();
}

async function main(): Promise<void> {
  const baseline = process.argv.includes("--baseline");
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss11323-measure-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => new Date().toISOString(),
  });
  try {
    const sessionIds: string[] = [];
    for (let i = 0; i < SESSIONS; i += 1) {
      const id = `measure-session-${i}`;
      sessionIds.push(id);
      await db.run(
        `INSERT INTO sessions (id, status, started_at, updated_at, harness, billing_mode)
         VALUES ($1, 'completed', $2, $2, 'claude', 'metered_api')`,
        id,
        isoAt(0)
      );
    }

    await bulkInsert(
      db,
      COST_EVENT_ROWS,
      (i) => [`cost-${i}`, sessionIds[i % SESSIONS], isoAt(i)],
      `INSERT INTO claude_code_cost_event
          (id, session_id, model, cost_usd, observed_at, attribution_key,
           attribution_source, data_revision)
        VALUES ($1, $2, 'claude-sonnet-4-5', 0.001, $3, '', 'otel', 1)`
    );

    await bulkInsert(
      db,
      TOOL_RESULT_ROWS,
      (i) => [`tool-${i}`, sessionIds[i % SESSIONS], isoAt(i)],
      `INSERT INTO claude_code_tool_result
          (id, session_id, tool_name, observed_at, result_key, data_revision)
        VALUES ($1, $2, 'Bash', $3, '', 1)`
    );

    for (const id of sessionIds) {
      await db.run(
        `INSERT INTO claude_code_telemetry_sync_cursor
           (source_key, session_id, synced_observed_to, rejected_attempts,
            deferred_attempts, data_revision, updated_at,
            delivered_protocol_version, delivered_attribution_digest)
         VALUES ($1, $2, $3, 0, 0, $4, $3, $5, $6)`,
        SOURCE_KEY,
        id,
        isoAt(TOOL_RESULT_ROWS + 1),
        effectiveDataRevision(),
        DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
        DELIVERED_DIGEST
      );
      await db.run(
        `INSERT INTO claude_code_telemetry_attribution_input (session_id, digest)
         VALUES ($1, $2)`,
        id,
        DELIVERED_DIGEST
      );
    }
    const drained = await timePass(db, baseline);

    await db.run(
      `UPDATE claude_code_telemetry_sync_cursor
          SET synced_observed_to = $1 WHERE source_key = $2 AND session_id = $3`,
      isoAt(0),
      SOURCE_KEY,
      sessionIds[0]
    );
    const owed = await timePass(db, baseline);

    await db.run(
      `UPDATE claude_code_telemetry_attribution_input SET digest = 'changed'
        WHERE session_id = $1`,
      sessionIds[1]
    );
    const attributionOwed = await timePass(db, baseline);

    process.stdout.write(
      `${JSON.stringify(
        {
          variant: baseline
            ? "before (no per-session floor)"
            : "after (ISS-11323 floor)",
          fixture: {
            costEventRows: COST_EVENT_ROWS,
            toolResultRows: TOOL_RESULT_ROWS,
            sessions: SESSIONS,
            unionOperands: CLAUDE_CODE_SIGNAL_SOURCES.length,
            note: "the other twelve families are EMPTY in this fixture; the measurement therefore covers the two largest tables only and understates the operand count's own contribution",
          },
          steadyStatePassMs: drained.ms,
          steadyStateCandidates: drained.rows,
          workOwedPassMs: owed.ms,
          workOwedCandidates: owed.rows,
          attributionOwedPassMs: attributionOwed.ms,
          attributionOwedCandidates: attributionOwed.rows,
          passes: PASSES,
        },
        null,
        2
      )}\n`
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

const PASSES = 5;

async function timePass(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  baseline: boolean
): Promise<{ ms: number; rows: number }> {
  const samples: number[] = [];
  let rows = 0;
  for (let i = 0; i < PASSES; i += 1) {
    const started = performance.now();
    rows = await db.prisma.read(async (client) => {
      if (baseline) {
        const result = await client.$queryRawUnsafe<{ session_id: string }[]>(
          `SELECT o.session_id AS session_id,
                  MAX(o.observed) AS latest_observed_at,
                  MIN(o.observed) AS earliest_observed_at
             FROM (${BASELINE_UNION}) AS o
             LEFT JOIN claude_code_telemetry_sync_cursor c
               ON c.source_key = ?1 AND c.session_id = o.session_id
            GROUP BY o.session_id
           HAVING c.synced_observed_to IS NULL
               OR c.data_revision IS NULL
               OR c.data_revision <> ?3
               OR MAX(o.observed) > c.synced_observed_to
               OR (c.last_error = ?4 AND c.updated_at < ?5)
            ORDER BY latest_observed_at ASC
            LIMIT ?2`,
          SOURCE_KEY,
          25,
          effectiveDataRevision(),
          "session_absent",
          new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString()
        );
        return result.length;
      }
      const result = await loadClaudeCodeTelemetryCandidates(
        client,
        SOURCE_KEY,
        25
      );
      return result.length;
    });
    samples.push(performance.now() - started);
  }
  samples.sort((a, b) => a - b);
  return { ms: Math.round(samples[Math.floor(PASSES / 2)] ?? 0), rows };
}

async function bulkInsert(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  count: number,
  argsFor: (index: number) => (string | undefined)[],
  sql: string
): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await db.run(sql, ...argsFor(i));
  }
}

await main();
