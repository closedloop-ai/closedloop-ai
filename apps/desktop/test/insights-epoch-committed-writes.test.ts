import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

test("ISS-7110: committed writes fire onCommittedWrite; rejected writes and reads do not", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss7110-epoch-"));
  let commits = 0;
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => "2026-08-18T12:00:00.000Z",
      onCommittedWrite: () => {
        commits += 1;
      },
    });
    try {
      await db.whenBootMaintenanceSettled();
      const base = commits;

      await db.run(
        `INSERT INTO agent_session_sync_outbox
           (source_key, external_session_id, status, sync_class, attempt_count,
            next_attempt_at, last_error, created_at, updated_at)
         VALUES (?, ?, 'pending', 'backfill', 0, NULL, NULL, ?, ?)`,
        "agent_sessions:ct-7110",
        "session-7110",
        "2026-08-18T12:00:00.000Z",
        "2026-08-18T12:00:00.000Z"
      );
      assert.equal(commits, base + 1, "a committed write must fire the seam");

      await assert.rejects(
        db.run(
          "INSERT INTO agent_session_sync_outbox (source_key) VALUES (?)",
          "agent_sessions:ct-7110"
        )
      );
      assert.equal(
        commits,
        base + 1,
        "a rejected write must not fire the seam"
      );

      await db.getSummary();
      assert.equal(commits, base + 1, "a read must not fire the seam");
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
