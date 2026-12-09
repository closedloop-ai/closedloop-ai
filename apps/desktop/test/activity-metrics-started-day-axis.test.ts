import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { upsertActivityMetricsRollup } from "../src/main/database/activity-metrics.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

const NOW = "2026-07-01T12:00:00.000Z";
const SESSION_ID = "s-iss6760-day-axis";
const STARTED_DAY = "2026-07-01";

test("ISS-6760: started_day is stored but carries no index, on any name", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6760-day-axis-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => NOW,
  });
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_activity_metrics");

    const indexes = await db.prisma.client.$queryRawUnsafe<{ name: string }[]>(
      "SELECT name FROM pragma_index_list('session_activity_metrics')"
    );
    const indexedColumns: string[] = [];
    for (const index of indexes) {
      const columns = await db.prisma.client.$queryRawUnsafe<
        { name: string | null }[]
      >("SELECT name FROM pragma_index_info($1)", index.name);
      for (const column of columns) {
        if (column.name !== null) {
          indexedColumns.push(column.name);
        }
      }
    }
    assert.equal(
      indexedColumns.includes("started_day"),
      false,
      "an index on started_day reads as an endorsement of a UTC group-by axis"
    );
    assert.ok(indexedColumns.includes("harness"));

    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, last_activity_at, harness, user_id, organization_id)
       VALUES ($1, $1, 'completed', $2, $2, $2, 'claude_code', 'user-1', NULL)`,
      SESSION_ID,
      NOW
    );
    await db.run(
      `INSERT INTO session_analytics
         (session_id, harness, human_turns, agent_turns, runtime_ms, started_day, is_human, event_count, updated_at)
       VALUES ($1, 'claude_code', 2, 2, 300000, $2, 0, 0, $3)`,
      SESSION_ID,
      STARTED_DAY,
      NOW
    );
    await db.run(
      `INSERT INTO session_activity_segments
         (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, observed_at)
       VALUES ('seg-1', $1, 'implement', 0, 100, 0.9, '[]', 4, NULL, $2)`,
      SESSION_ID,
      NOW
    );
    await db.run(
      `INSERT INTO token_events (session_id, model, created_at, cost_usd_estimated)
       VALUES ($1, 'model-0', $2, 1.0)`,
      SESSION_ID,
      new Date(50).toISOString()
    );

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertActivityMetricsRollup(tx, SESSION_ID, NOW)
      )
    );

    const rows = await db.prisma.client.$queryRawUnsafe<
      { started_day: string | null }[]
    >(
      "SELECT started_day FROM session_activity_metrics WHERE session_id = $1",
      SESSION_ID
    );
    assert.equal(rows[0]?.started_day, STARTED_DAY);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
