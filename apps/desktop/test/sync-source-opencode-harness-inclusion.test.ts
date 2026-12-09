import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Harness } from "@repo/lib/harness/types";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { getSharedAgentSessionUsage } from "../src/main/session/shared-agent-sessions-api.js";

test("ISS-4627: an OpenCode session is enumerated by the sync cursor and counted in the harness rollup", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4627-opencode-"));
  try {
    const dataDir = path.join(dir, "agent-dashboard.pgdata");
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "api",
      now: () => "2026-07-29T12:00:00.000Z",
    });
    try {
      await insertSession(db, {
        id: "s-claude",
        harness: Harness.Claude,
        startedAt: "2026-03-10T10:00:00.000Z",
      });
      await insertSession(db, {
        id: "s-opencode",
        harness: Harness.OpenCode,
        startedAt: "2026-03-11T10:00:00.000Z",
      });

      const cursorRows = await db.syncSource.listAllSessionCursorRows();
      const cursorIds = new Set(cursorRows.map((row) => row.id));
      assert.ok(
        cursorIds.has("s-opencode"),
        "the OpenCode session must be enumerated by listAllSessionCursorRows (sync-eligible)"
      );
      assert.ok(
        cursorIds.has("s-claude"),
        "the Claude session is enumerated too (sanity: the walk is not empty)"
      );

      const usage = await getSharedAgentSessionUsage(db.syncSource);
      assert.equal(
        harnessCount(usage.byHarness, Harness.OpenCode),
        1,
        "the OpenCode session must be counted in the byHarness rollup (visible in the Sessions/sync UI)"
      );
      assert.equal(
        harnessCount(usage.byHarness, Harness.Claude),
        1,
        "the Claude session is counted too (content-blind rollup)"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4627: an unknown/future harness degrades to INCLUDED, not silently dropped (version-skew)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4627-unknown-"));
  try {
    const dataDir = path.join(dir, "agent-dashboard.pgdata");
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "api",
      now: () => "2026-07-29T12:00:00.000Z",
    });
    try {
      await insertSession(db, {
        id: "s-future",
        harness: unknownFutureHarness,
        startedAt: "2026-03-12T10:00:00.000Z",
      });

      const cursorRows = await db.syncSource.listAllSessionCursorRows();
      assert.ok(
        cursorRows.some((row) => row.id === "s-future"),
        "an unknown harness must still be enumerated for sync (default-include, never dropped)"
      );

      const usage = await getSharedAgentSessionUsage(db.syncSource);
      assert.equal(
        harnessCount(usage.byHarness, unknownFutureHarness),
        1,
        "an unknown harness must still be counted in the byHarness rollup (visible, not omitted)"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const unknownFutureHarness = "future-cli";

async function insertSession(
  db: SqliteDb,
  seed: { id: string; harness: string; startedAt: string }
): Promise<void> {
  await db.run(
    `INSERT INTO sessions
       (id, status, started_at, updated_at, ended_at, harness, billing_mode)
     VALUES ($1, 'completed', $2, $2, $2, $3, 'api')`,
    seed.id,
    seed.startedAt,
    seed.harness
  );
}

function harnessCount(
  byHarness: readonly { harness: string; sessionCount: number }[],
  harness: string
): number {
  return byHarness.find((row) => row.harness === harness)?.sessionCount ?? 0;
}
