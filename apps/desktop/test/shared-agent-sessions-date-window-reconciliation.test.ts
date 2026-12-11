import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import {
  type AgentSessionUsageAggregateFilters,
  SessionListCursorSortKey,
} from "../src/main/agent-sync/agent-session-read-model.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  getSharedAgentSessionAnalytics,
  getSharedAgentSessions,
  getSharedAgentSessionUsage,
} from "../src/main/session/shared-agent-sessions-api.js";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../src/shared/session-date-window-contract.js";
import type { SharedAgentSessionsListRequest } from "../src/shared/shared-agent-sessions-contract.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const WINDOW_START = "2026-06-10T00:00:00.000Z";
const WINDOW_END = "2026-06-17T00:00:00.000Z";
const BEFORE_WINDOW = "2026-06-01T09:00:00.000Z";
const IN_WINDOW_EARLY = "2026-06-11T09:00:00.000Z";
const IN_WINDOW_LATE = "2026-06-16T09:00:00.000Z";
const AFTER_WINDOW = "2026-07-01T09:00:00.000Z";

const SEARCH_TOKEN = "reconcile";

const STRADDLING_SESSION_ID = "s-straddles-window-start";

const ALL_SESSION_IDS = [
  STRADDLING_SESSION_ID,
  "s-inside-early",
  "s-inside-late",
  "s-entirely-before",
  "s-entirely-after",
];

type SeedSession = {
  id: string;
  startedAt: string;
  lastActivityAt: string;
  status?: string;
};

async function insertSession(db: SqliteDb, seed: SeedSession): Promise<void> {
  await db.run(
    `INSERT INTO sessions
       (id, name, status, started_at, updated_at, last_activity_at, harness, billing_mode)
     VALUES ($1, $2, $3, $4, $5, $6, 'claude', 'api')`,
    seed.id,
    `${SEARCH_TOKEN}-${seed.id}`,
    seed.status ?? "inactive",
    seed.startedAt,
    seed.lastActivityAt,
    seed.lastActivityAt
  );
  await db.run(
    `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
     VALUES ($1, $2, 'user', NULL, $3)`,
    `${seed.id}-evt`,
    seed.id,
    seed.lastActivityAt
  );
}

async function seedPopulation(db: SqliteDb): Promise<void> {
  await insertSession(db, {
    id: STRADDLING_SESSION_ID,
    startedAt: BEFORE_WINDOW,
    lastActivityAt: IN_WINDOW_LATE,
  });
  await insertSession(db, {
    id: "s-inside-early",
    startedAt: IN_WINDOW_EARLY,
    lastActivityAt: IN_WINDOW_EARLY,
  });
  await insertSession(db, {
    id: "s-inside-late",
    startedAt: IN_WINDOW_EARLY,
    lastActivityAt: IN_WINDOW_LATE,
  });
  await insertSession(db, {
    id: "s-entirely-before",
    startedAt: BEFORE_WINDOW,
    lastActivityAt: BEFORE_WINDOW,
  });
  await insertSession(db, {
    id: "s-entirely-after",
    startedAt: AFTER_WINDOW,
    lastActivityAt: AFTER_WINDOW,
  });
}

async function openDb(label: string): Promise<{
  db: SqliteDb;
  dir: string;
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), `iss5443-${label}-`));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => "2026-06-17T12:00:00.000Z",
  });
  return { db, dir };
}

async function readBoth(
  source: AgentSessionSyncSource,
  request: SharedAgentSessionsListRequest
): Promise<{ listTotal: number; kpiTotal: number; listIds: string[] }> {
  const [list, usage] = await Promise.all([
    getSharedAgentSessions(source, request),
    getSharedAgentSessionUsage(source, request),
  ]);
  return {
    listTotal: list.total,
    kpiTotal: usage.totalSessions,
    listIds: list.items.map((item) => item.id),
  };
}

test("desktop Sessions KPI reconciles with its own list on every path combination (ISS-5443)", async () => {
  const { db, dir } = await openDb("reconcile");
  try {
    await seedPopulation(db);
    const source = db.syncSource as AgentSessionSyncSource;
    const window = {
      startDate: WINDOW_START,
      endDate: WINDOW_END,
      sortBy: SessionListCursorSortKey.LastActivity,
    };

    const cases: { name: string; request: SharedAgentSessionsListRequest }[] = [
      { name: "SQL list / SQL usage", request: { ...window } },
      {
        name: "hydrated list / hydrated usage (search)",
        request: { ...window, search: SEARCH_TOKEN },
      },
      {
        name: "SQL list / SQL usage (status)",
        request: { ...window, statuses: ["inactive"] },
      },
      {
        name: "hydrated list / hydrated usage",
        request: { ...window, search: SEARCH_TOKEN, statuses: ["inactive"] },
      },
      {
        name: "hydrated list / lightweight usage (explicit ids)",
        request: { ...window, ids: ALL_SESSION_IDS },
      },
    ];

    for (const { name, request } of cases) {
      const { listTotal, kpiTotal, listIds } = await readBoth(source, request);

      assert.equal(
        kpiTotal,
        listTotal,
        `${name}: KPI (${kpiTotal}) must equal the list total (${listTotal})`
      );
      assert.equal(listTotal, 3, `${name}: expected the 3 in-window sessions`);
      assert.ok(
        listIds.includes(STRADDLING_SESSION_ID),
        `${name}: the session that started before the window but was active inside it must be listed`
      );
    }
  } finally {
    await db.close?.();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a window with no activity still reads a genuine zero on both halves (ISS-5443)", async () => {
  const { db, dir } = await openDb("zero");
  try {
    await seedPopulation(db);
    const source = db.syncSource as AgentSessionSyncSource;
    const { listTotal, kpiTotal } = await readBoth(source, {
      startDate: "2026-06-18T00:00:00.000Z",
      endDate: "2026-06-20T00:00:00.000Z",
      sortBy: SessionListCursorSortKey.LastActivity,
    });
    assert.equal(listTotal, 0);
    assert.equal(kpiTotal, 0);
  } finally {
    await db.close?.();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the analytics read shares the surface activity window (ISS-9525/9526)", async () => {
  const { db, dir } = await openDb("analytics");
  try {
    await seedPopulation(db);
    const inner = db.syncSource as AgentSessionSyncSource;
    const seen: AgentSessionUsageAggregateFilters[] = [];
    const recording: AgentSessionSyncSource = {
      ...inner,
      aggregateAnalytics: (filters, cache) => {
        seen.push(filters);
        return inner.aggregateAnalytics?.(filters, cache) as never;
      },
      aggregateUsage: (filters) => {
        seen.push(filters);
        return inner.aggregateUsage?.(filters) as never;
      },
    };
    const window = { startDate: WINDOW_START, endDate: WINDOW_END };

    await getSharedAgentSessionAnalytics(recording, window);
    assert.deepEqual(
      seen.map((f) => f.dateWindowField),
      [SESSIONS_SURFACE_DATE_WINDOW_FIELD]
    );

    seen.length = 0;
    await getSharedAgentSessionUsage(recording, window);
    assert.deepEqual(
      seen.map((f) => f.dateWindowField),
      [SESSIONS_SURFACE_DATE_WINDOW_FIELD]
    );
  } finally {
    await db.close?.();
    await rm(dir, { recursive: true, force: true });
  }
});
