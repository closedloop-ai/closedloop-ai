import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { upsertActivityMetricsRollup } from "../src/main/database/activity-metrics.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

const NOW = "2026-07-01T12:00:00.000Z";
const SESSION_ID = "s-iss6417-nanos";

const UNREPRESENTABLE_MS = 9_000_000_000_000_000;

const CLOSE = 1e-9;

test("a segment span no Date can represent does not cost the session its metrics row", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6417-span-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => NOW,
  });
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_activity_metrics");

    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, last_activity_at, harness, user_id, organization_id)
       VALUES ($1, $1, 'completed', $2, $2, $2, 'claude_code', 'user-1', NULL)`,
      SESSION_ID,
      NOW
    );
    await db.run(
      `INSERT INTO session_analytics
         (session_id, harness, human_turns, agent_turns, runtime_ms, started_day, is_human, event_count, updated_at)
       VALUES ($1, 'claude_code', 10, 0, 60000, '2026-07-01', 0, 0, $2)`,
      SESSION_ID,
      NOW
    );

    for (const seg of [
      { id: "seg-ok", startMs: 0, endMs: 100 },
      {
        id: "seg-unrepresentable",
        startMs: UNREPRESENTABLE_MS,
        endMs: UNREPRESENTABLE_MS + 100,
      },
    ]) {
      await db.run(
        `INSERT INTO session_activity_segments
           (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, observed_at)
         VALUES ($1, $2, 'implement', $3, $4, 0.9, '[]', 4, NULL, $5)`,
        seg.id,
        SESSION_ID,
        seg.startMs,
        seg.endMs,
        NOW
      );
    }
    await db.run(
      `INSERT INTO token_events (session_id, model, created_at, cost_usd_estimated)
       VALUES ($1, 'model-0', $2, 3.0)`,
      SESSION_ID,
      new Date(50).toISOString()
    );

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertActivityMetricsRollup(tx, SESSION_ID, NOW)
      )
    );

    const rows = await db.prisma.client.$queryRawUnsafe<
      {
        segment_count: number;
        covered_segment_count: number;
        covered_spend_usd: number;
        total_spend_usd: number;
      }[]
    >(
      "SELECT * FROM session_activity_metrics WHERE session_id = $1",
      SESSION_ID
    );
    const row = rows[0];

    assert.equal(row?.segment_count, 2);
    assert.equal(row?.covered_segment_count, 2);
    assert.ok(Math.abs((row?.covered_spend_usd ?? 0) - 3.0) <= CLOSE);
    assert.ok(Math.abs((row?.total_spend_usd ?? 0) - 3.0) <= CLOSE);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
