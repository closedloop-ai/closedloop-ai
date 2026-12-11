import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { createSessionAttributionResolverCache } from "../src/main/agent-sync/agent-session-attribution.js";
import { SessionListCursorSortKey } from "../src/main/agent-sync/agent-session-read-model.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { insertSqliteSession } from "./sqlite-session-fixtures.js";

const HYDRATE_CHUNK_BOUNDARY_SESSIONS = 205;

async function withDatabase(
  run: (
    db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>
  ) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-dashboard-sqlite-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "api",
    now: () => "2026-06-07T12:00:00.000Z",
  });
  try {
    await run(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("the natural-order cursor page returns the same sequence as the whole-corpus cursor rows", async () => {
  await withDatabase(async (db) => {
    await insertSqliteSession(db, "b-oldest", {
      updatedAt: "2026-06-16T12:00:00.000Z",
    });
    await insertSqliteSession(db, "a-newest", {
      updatedAt: "2026-06-19T12:00:00.000Z",
    });
    await insertSqliteSession(db, "c-middle", {
      updatedAt: "2026-06-17T12:00:00.000Z",
    });
    await insertSqliteSession(db, "a-newest-tie", {
      updatedAt: "2026-06-19T12:00:00.000Z",
    });

    const fallbackOrder = (await db.syncSource.listAllSessionCursorRows()).map(
      (row) => row.id
    );
    const page = await db.syncSource.listSessionCursorPage?.({
      limit: 10,
      offset: 0,
      sortBy: SessionListCursorSortKey.Updated,
      sortDir: "desc",
    });

    assert.deepEqual(
      page?.rows.map((row) => row.id),
      fallbackOrder
    );
    assert.deepEqual(fallbackOrder, [
      "a-newest-tie",
      "a-newest",
      "c-middle",
      "b-oldest",
    ]);
    assert.equal(page?.total, 4);
  });
});

test("the natural-order page slices by offset without dropping or duplicating a row", async () => {
  await withDatabase(async (db) => {
    for (let index = 0; index < 6; index++) {
      await insertSqliteSession(db, `session-${index}`, {
        updatedAt: `2026-06-${String(10 + index).padStart(2, "0")}T12:00:00.000Z`,
      });
    }

    const all = (await db.syncSource.listAllSessionCursorRows()).map(
      (row) => row.id
    );
    const pages: string[] = [];
    for (let offset = 0; offset < 6; offset += 2) {
      const page = await db.syncSource.listSessionCursorPage?.({
        limit: 2,
        offset,
        sortBy: SessionListCursorSortKey.Updated,
        sortDir: "desc",
      });
      pages.push(...(page?.rows ?? []).map((row) => row.id));
    }

    assert.deepEqual(pages, all);
    assert.equal(new Set(pages).size, 6);
  });
});

test("the natural-order page applies a window and a search, and answers past its total", async () => {
  await withDatabase(async (db) => {
    await insertSqliteSession(db, "in-window-match", {
      name: "alpha run",
      updatedAt: "2026-06-18T12:00:00.000Z",
      startedAt: "2026-06-18T12:00:00.000Z",
    });
    await insertSqliteSession(db, "in-window-miss", {
      name: "beta run",
      updatedAt: "2026-06-17T12:00:00.000Z",
      startedAt: "2026-06-17T12:00:00.000Z",
    });
    await insertSqliteSession(db, "out-of-window", {
      name: "alpha run",
      updatedAt: "2020-01-01T12:00:00.000Z",
      startedAt: "2020-01-01T12:00:00.000Z",
    });

    const page = await db.syncSource.listSessionCursorPage?.({
      limit: 10,
      offset: 0,
      sortBy: SessionListCursorSortKey.Updated,
      sortDir: "desc",
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      endDate: new Date("2026-12-31T00:00:00.000Z"),
      search: "alpha",
    });

    assert.deepEqual(
      page?.rows.map((row) => row.id),
      ["in-window-match"]
    );
    assert.equal(page?.total, 1);

    for (const offset of [1, 5]) {
      const beyond = await db.syncSource.listSessionCursorPage?.({
        limit: 10,
        offset,
        sortBy: SessionListCursorSortKey.Updated,
        sortDir: "desc",
        startDate: new Date("2026-01-01T00:00:00.000Z"),
        endDate: new Date("2026-12-31T00:00:00.000Z"),
        search: "alpha",
      });
      assert.deepEqual(beyond?.rows ?? [], []);
      assert.equal(beyond?.total, 1);
    }
  });
});

test("loadSyncedSessions returns one row per requested id across its internal chunk boundary", async () => {
  await withDatabase(async (db) => {
    const ids: string[] = [];
    for (let index = 0; index < HYDRATE_CHUNK_BOUNDARY_SESSIONS; index++) {
      const id = `chunked-session-${String(index).padStart(4, "0")}`;
      ids.push(id);
      await insertSqliteSession(db, id, {
        updatedAt: "2026-06-18T12:00:00.000Z",
      });
    }

    const loaded = await db.syncSource.loadSyncedSessions(
      ids,
      createSessionAttributionResolverCache(),
      { omitEventData: true }
    );

    assert.equal(loaded.length, HYDRATE_CHUNK_BOUNDARY_SESSIONS);
    assert.deepEqual(
      [...loaded.map((entry) => entry.externalSessionId)].sort(),
      [...ids].sort()
    );
  });
});
