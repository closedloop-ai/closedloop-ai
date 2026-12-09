import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { SessionListCursorSortKey } from "../src/main/agent-sync/agent-session-read-model.js";
import { listCursorPageSortSql } from "../src/main/database/session-aggregate-filters.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  insertSqliteEvent,
  insertSqliteSession,
} from "./sqlite-session-fixtures.js";

const LAST_ACTIVITY_SORT_INDEX = "idx_sessions_last_activity_started";
const TEMP_BTREE_SORT_PATTERN = /TEMP B-TREE FOR ORDER BY/i;

test("SQLite sync cursor rows are ordered by update time", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-dashboard-sqlite-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "api",
    now: () => "2026-06-07T12:00:00.000Z",
  });

  try {
    await insertSqliteSession(db, "newest-session-time", {
      startedAt: "2026-06-18T12:00:00.000Z",
      updatedAt: "2026-06-18T12:00:00.000Z",
    });
    await insertSqliteSession(db, "newest-update-time", {
      startedAt: "2026-06-17T12:00:00.000Z",
      updatedAt: "2026-06-19T12:00:00.000Z",
    });
    await insertSqliteSession(db, "newest-update-tie", {
      startedAt: "2026-06-16T12:00:00.000Z",
      updatedAt: "2026-06-19T12:00:00.000Z",
    });

    const rows = await db.syncSource.listAllSessionCursorRows();
    const topRows = await db.syncSource.listTopSessionCursorRows?.();

    assert.deepEqual(
      rows.map((row) => row.id),
      ["newest-update-time", "newest-update-tie", "newest-session-time"]
    );
    assert.deepEqual(
      topRows?.map((row) => row.id),
      ["newest-update-time", "newest-update-tie"]
    );

    await insertSqliteEvent(
      db,
      "newest-session-time",
      "2026-06-20T12:00:00.000Z"
    );
    const activityPage = await db.syncSource.listSessionCursorPage?.({
      limit: 2,
      offset: 0,
      sortBy: "lastActivity",
      sortDir: "desc",
    });
    assert.deepEqual(
      activityPage?.rows.map((row) => row.id),
      ["newest-session-time", "newest-update-time"]
    );
    assert.equal(activityPage?.total, 3);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("SQLite session cursor page applies date and search filters before paging", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-dashboard-sqlite-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "api",
    now: () => "2026-06-24T12:00:00.000Z",
  });

  try {
    await insertSqliteSession(db, "old-matching-branch", {
      name: "fea-2161 old session",
      startedAt: "2026-06-17T00:00:00.000Z",
      metadata: JSON.stringify({ gitBranch: "fea-2161" }),
    });
    await insertSqliteSession(db, "recent-other-branch", {
      startedAt: "2026-06-20T00:00:00.000Z",
      metadata: JSON.stringify({ gitBranch: "fea-9999" }),
    });
    await insertSqliteSession(db, "recent-matching-branch", {
      name: "fea-2161 recent session",
      startedAt: "2026-06-21T00:00:00.000Z",
      metadata: JSON.stringify({ gitBranch: "fea-2161" }),
    });

    const page = await db.syncSource.listSessionCursorPage?.({
      limit: 25,
      offset: 0,
      sortBy: "lastActivity",
      sortDir: "desc",
      startDate: new Date("2026-06-18T00:00:00.000Z"),
      search: "fea-2161",
    });

    assert.deepEqual(
      page?.rows.map((row) => row.id),
      ["recent-matching-branch"]
    );
    assert.equal(page?.total, 1);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("SQLite session cursor page filters by the Status facet before paging", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-dashboard-sqlite-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "api",
    now: () => "2026-06-24T12:00:00.000Z",
  });

  try {
    await insertSqliteSession(db, "s-inactive", {
      status: "inactive",
      startedAt: "2026-06-21T00:00:00.000Z",
    });
    await insertSqliteSession(db, "s-error", {
      status: "error",
      startedAt: "2026-06-22T00:00:00.000Z",
    });
    await insertSqliteSession(db, "s-waiting", {
      status: "active",
      startedAt: "2026-06-23T00:00:00.000Z",
      awaitingInputSince: "2026-06-23T01:00:00.000Z",
    });
    const pageFor = (statuses: string[]) =>
      db.syncSource.listSessionCursorPage?.({
        limit: 25,
        offset: 0,
        sortBy: "lastActivity",
        sortDir: "desc",
        statuses,
      });

    const inactive = await pageFor(["inactive"]);
    assert.deepEqual(
      inactive?.rows.map((row) => row.id),
      ["s-inactive"]
    );
    assert.equal(inactive?.total, 1);

    const retired = await pageFor(["completed"]);
    assert.deepEqual(
      retired?.rows.map((row) => row.id),
      []
    );

    const waiting = await pageFor(["waiting"]);
    assert.deepEqual(
      waiting?.rows.map((row) => row.id),
      []
    );

    const multi = await pageFor(["inactive", "error"]);
    assert.deepEqual(
      multi?.rows.map((row) => row.id),
      ["s-error", "s-inactive"]
    );
    assert.equal(multi?.total, 2);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("SQLite session cursor page filters the date window by recent activity", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-dashboard-sqlite-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "api",
    now: () => "2026-06-24T12:00:00.000Z",
  });

  try {
    await insertSqliteSession(db, "old-start-recent-activity", {
      startedAt: "2026-06-01T00:00:00.000Z",
    });
    await insertSqliteEvent(
      db,
      "old-start-recent-activity",
      "2026-06-23T00:00:00.000Z"
    );
    await insertSqliteSession(db, "recent-start-no-events", {
      startedAt: "2026-06-22T00:00:00.000Z",
    });
    await insertSqliteSession(db, "old-start-old-activity", {
      startedAt: "2026-06-01T00:00:00.000Z",
    });
    await insertSqliteEvent(
      db,
      "old-start-old-activity",
      "2026-06-02T00:00:00.000Z"
    );

    const page = await db.syncSource.listSessionCursorPage?.({
      limit: 25,
      offset: 0,
      sortBy: "lastActivity",
      sortDir: "desc",
      startDate: new Date("2026-06-18T00:00:00.000Z"),
    });

    assert.deepEqual(
      page?.rows.map((row) => row.id),
      ["old-start-recent-activity", "recent-start-no-events"]
    );
    assert.equal(page?.total, 2);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("cursor last-activity sort uses denormalized last_activity_at and matches the old MAX(events.created_at) semantics", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-dashboard-sqlite-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "api",
    now: () => "2026-06-07T12:00:00.000Z",
  });

  try {
    await insertSqliteSession(db, "alpha", {
      startedAt: "2026-06-01T00:00:00.000Z",
    });
    await insertSqliteEvent(db, "alpha", "2026-06-02T00:00:00.000Z");
    await insertSqliteEvent(db, "alpha", "2026-06-10T00:00:00.000Z");

    await insertSqliteSession(db, "bravo", {
      startedAt: "2026-06-03T00:00:00.000Z",
    });
    await insertSqliteEvent(db, "bravo", "2026-06-05T00:00:00.000Z");

    await insertSqliteSession(db, "charlie", {
      startedAt: "2026-06-08T00:00:00.000Z",
    });

    await insertSqliteSession(db, "delta", {
      startedAt: "2026-06-08T00:00:00.000Z",
    });

    const expectedDesc = ["alpha", "delta", "charlie", "bravo"];

    const fullDesc = await db.syncSource.listSessionCursorPage?.({
      limit: 10,
      offset: 0,
      sortBy: "lastActivity",
      sortDir: "desc",
    });
    assert.deepEqual(
      fullDesc?.rows.map((row) => row.id),
      expectedDesc
    );
    assert.equal(fullDesc?.total, 4);

    for (const direction of ["DESC", "ASC"] as const) {
      const { source, orderBy } = listCursorPageSortSql(
        SessionListCursorSortKey.LastActivity,
        direction
      );
      const plan = await db.prisma.client.$queryRawUnsafe<{ detail: string }[]>(
        `EXPLAIN QUERY PLAN
           WITH activity AS (
             SELECT
               s.id,
               s.updated_at,
               s.started_at AS sort_started_at,
               s.last_activity_at AS sort_last_activity_at,
               s.started_at AS tie_started_at
             FROM ${source}
           )
           SELECT id, updated_at
           FROM activity
           ORDER BY ${orderBy}
           LIMIT 10 OFFSET 0`
      );
      const planText = plan.map((r) => r.detail).join("\n");
      assert.ok(
        planText.includes(LAST_ACTIVITY_SORT_INDEX),
        `last-activity ${direction} sort must use ${LAST_ACTIVITY_SORT_INDEX}; plan was:\n${planText}`
      );
      assert.ok(
        !TEMP_BTREE_SORT_PATTERN.test(planText),
        `last-activity ${direction} sort must not require a temp-b-tree filesort; plan was:\n${planText}`
      );
    }

    const recomputed = await db.prisma.client.$queryRawUnsafe<
      { id: string; key: string }[]
    >(
      `SELECT s.id AS id,
              COALESCE(
                (SELECT MAX(CASE WHEN e.created_at GLOB
                   '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
                   THEN e.created_at ELSE NULL END)
                 FROM events e WHERE e.session_id = s.id),
                CASE WHEN s.started_at GLOB
                  '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
                  THEN s.started_at ELSE '1970-01-01T00:00:00.000Z' END
              ) AS key
       FROM sessions s
       ORDER BY key DESC, s.id DESC`
    );
    assert.deepEqual(
      recomputed.map((row) => row.id),
      expectedDesc,
      "stored column ordering must equal the old per-page MAX(events) computation"
    );
    const stored = await db.prisma.client.$queryRawUnsafe<
      {
        id: string;
        last_activity_at: string;
      }[]
    >("SELECT id, last_activity_at FROM sessions ORDER BY id");
    const byId = new Map(stored.map((r) => [r.id, r.last_activity_at]));
    assert.equal(byId.get("alpha"), "2026-06-10T00:00:00.000Z");
    assert.equal(byId.get("bravo"), "2026-06-05T00:00:00.000Z");
    assert.equal(byId.get("charlie"), "2026-06-08T00:00:00.000Z");
    assert.equal(byId.get("delta"), "2026-06-08T00:00:00.000Z");

    const fullAsc = await db.syncSource.listSessionCursorPage?.({
      limit: 10,
      offset: 0,
      sortBy: "lastActivity",
      sortDir: "asc",
    });
    assert.deepEqual(
      fullAsc?.rows.map((row) => row.id),
      ["bravo", "delta", "charlie", "alpha"]
    );

    const page1 = await db.syncSource.listSessionCursorPage?.({
      limit: 2,
      offset: 0,
      sortBy: "lastActivity",
      sortDir: "desc",
    });
    const page2 = await db.syncSource.listSessionCursorPage?.({
      limit: 2,
      offset: 2,
      sortBy: "lastActivity",
      sortDir: "desc",
    });
    assert.deepEqual(
      [
        ...(page1?.rows.map((r) => r.id) ?? []),
        ...(page2?.rows.map((r) => r.id) ?? []),
      ],
      expectedDesc
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
