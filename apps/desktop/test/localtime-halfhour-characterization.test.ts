import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";

process.env.TZ = "Asia/Kolkata";

test("TZ pin canary: process is running under Asia/Kolkata (+05:30)", () => {
  assert.equal(new Date("2026-06-20T00:00:00.000Z").getTimezoneOffset(), -330);
});

test("libSQL strftime 'localtime' buckets by half-hour offset (day advances, hour wraps)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea2430-halfhour-"));
  const { db } = await openMigrationDatabase(path.join(dir, "halfhour.sqlite"));
  try {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        session_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
    await db.query(
      `INSERT INTO events (session_id, event_type, created_at)
       VALUES ('hh', 'Stop', '2026-06-20T18:45:00.000Z'),
              ('hh', 'Stop', '2026-06-20T06:15:00.000Z')`
    );

    const result = await db.query<{ day: string; hour: number; n: number }>(
      `SELECT strftime('%Y-%m-%d', created_at, 'localtime') AS day,
              CAST(strftime('%H', created_at, 'localtime') AS INTEGER) AS hour,
              COUNT(*) AS n
       FROM events
       GROUP BY day, hour
       ORDER BY day, hour`
    );

    assert.deepEqual(
      result.rows.map((r) => ({
        day: r.day,
        hour: Number(r.hour),
        n: Number(r.n),
      })),
      [
        { day: "2026-06-20", hour: 11, n: 1 },
        { day: "2026-06-21", hour: 0, n: 1 },
      ]
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
