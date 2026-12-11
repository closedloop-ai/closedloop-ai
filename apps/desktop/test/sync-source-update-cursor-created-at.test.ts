import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openTestDb } from "./agent-db-test-utils.js";
import { makeSession } from "./normalized-session-test-utils.js";

const BEFORE_EVERY_ROW = "2000-01-01T00:00:00.000Z";
const STARTED_AT = "2026-06-07T00:00:00.000Z";

test("the incremental and backfill-walk cursor rows carry the imported created_at, and NULL for an unfilled row", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cursor-created-at-"));
  const db = await openTestDb(dir);
  try {
    await db.importer.importSession(
      makeSession({
        sessionId: "imported",
        startedAt: STARTED_AT,
        endedAt: "2026-06-07T00:05:00.000Z",
      }),
      "claude"
    );
    await db.run(
      `INSERT INTO sessions (id, status, started_at, updated_at, harness)
       VALUES ($1, 'running', $2, $2, 'codex')`,
      "unfilled",
      STARTED_AT
    );
    const [stored] = await db.prisma.client.$queryRawUnsafe<
      { created_at: string | null }[]
    >("SELECT created_at FROM sessions WHERE id = $1", "imported");
    assert.equal(stored?.created_at, STARTED_AT);

    const rows = await db.syncSource.listUpdatedSessionCursorRows(
      BEFORE_EVERY_ROW,
      []
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    assert.equal(byId.get("imported")?.created_at, STARTED_AT);
    const unfilled = byId.get("unfilled");
    assert.ok(unfilled, "the unfilled row is selected");
    assert.ok(Object.hasOwn(unfilled, "created_at"));
    assert.equal(unfilled.created_at, null);

    const walkRows = await db.syncSource.listAllSessionCursorRows();
    const walkById = new Map(walkRows.map((row) => [row.id, row]));
    assert.equal(walkById.get("imported")?.created_at, STARTED_AT);
    assert.equal(walkById.get("unfilled")?.created_at, null);
    const topRows = (await db.syncSource.listTopSessionCursorRows?.()) ?? [];
    assert.ok(topRows.length > 0, "the top slice is read");
    assert.ok(topRows.every((row) => Object.hasOwn(row, "created_at")));
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
