import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  SyncedAgentSessionEvent,
  TokenEventCostPoint,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { SESSION_DETAIL_EVENT_MAX_ROWS } from "@repo/api/src/types/agent-session-detail-limits";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type {
  AgentSessionSyncSource,
  SessionEventCounts,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { getSharedAgentSessionDetail } from "../src/main/session/shared-agent-session-detail-read.js";
import { projectedEventRowCount } from "./helpers/turn-item-rows.js";

const SESSION_ID = "cap-session";
const SESSION_STARTED_AT = "2026-07-10T00:00:00.000Z";

const LAST_EVENT_AT = "2026-07-10T00:00:04.000Z";

const WHOLE_RUN_LAST_ACTIVITY_AT = "2026-07-10T03:00:00.000Z";

function emptyAttributionCache() {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

function eventValues(sessionId: string, count: number): string {
  const rows: string[] = [];
  for (let index = 0; index < count; index++) {
    const at = new Date(Date.UTC(2026, 6, 10, 0, 0, index)).toISOString();
    rows.push(`('${sessionId}-e${index}', '${sessionId}', 'user', '${at}')`);
  }
  return rows.join(", ");
}

function syncedSession(
  count: number,
  overrides?: Partial<SyncedAgentSession>
): SyncedAgentSession {
  const events: SyncedAgentSessionEvent[] = [];
  for (let index = 0; index < count; index++) {
    events.push({
      externalEventId: `e${index}`,
      agentExternalId: null,

      eventType: "tool_error",
      toolName: "Bash",
      createdAt: new Date(Date.UTC(2026, 6, 10, 0, 0, 0, index)).toISOString(),
    });
  }
  return {
    externalSessionId: SESSION_ID,
    name: "Capped session",
    status: "completed",
    harness: "claude",
    cwd: "/tmp/cap",
    model: "gpt-test",
    startedAt: "2026-07-10T00:00:00.000Z",
    updatedAt: "2026-07-10T01:00:00.000Z",
    endedAt: "2026-07-10T02:00:00.000Z",
    awaitingInputSince: null,
    metadata: null,
    attribution: null,
    agents: [],
    events,
    tokenUsageByModel: [],
    ...overrides,
  };
}

type SeenLoad = {
  options?: { eventRowCap?: number };
  countIdRequests?: string[][];
};

function fakeSource(
  session: SyncedAgentSession,
  seen: SeenLoad,
  eventCounts?: SessionEventCounts,
  tokenEvents?: TokenEventCostPoint[]
): AgentSessionSyncSource {
  return {
    ...(tokenEvents
      ? { loadSessionTokenEvents: () => Promise.resolve(tokenEvents) }
      : {}),
    listAllSessionCursorRows: () => [],
    listSessionCursorPage: () => ({ rows: [], total: 0 }),
    listUpdatedSessionCursorRows: () => [],
    loadSyncedSessions: (
      _ids: readonly string[],
      _cache: unknown,
      options?: { eventRowCap?: number }
    ) => {
      seen.options = options;
      return [session];
    },
    loadSessionEventCounts: (ids: string[]) => {
      seen.countIdRequests = [...(seen.countIdRequests ?? []), ids];
      return new Map(
        eventCounts ? [[session.externalSessionId, eventCounts]] : []
      );
    },
  } as unknown as AgentSessionSyncSource;
}

test("ISS-5407: the SQLite event read bounds each session at eventRowCap + 1, not the batch total", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5407-event-cap-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => "2026-07-10T00:00:00.000Z",
  });
  try {
    await db.run(
      "INSERT INTO sessions (id, status) VALUES ('cap-a','completed'), ('cap-b','completed')"
    );
    await db.run(
      `INSERT INTO events (id, session_id, event_type, created_at)
       VALUES ${eventValues("cap-a", 5)}, ${eventValues("cap-b", 5)}`
    );

    const sessions = await db.syncSource.loadSyncedSessions(
      ["cap-a", "cap-b"],
      emptyAttributionCache(),
      { eventRowCap: 2 }
    );
    const byId = new Map(
      sessions.map((session) => [session.externalSessionId, session])
    );

    assert.equal(byId.get("cap-a")?.events.length, 3, "cap-a reads cap + 1");
    assert.equal(byId.get("cap-b")?.events.length, 3, "cap-b reads cap + 1");

    assert.equal(byId.get("cap-a")?.events[0]?.externalEventId, "cap-a-e0");
    assert.equal(byId.get("cap-a")?.events[2]?.externalEventId, "cap-a-e2");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5407: the SQLite event read stays unbounded when no cap is passed (the sync lane)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5407-event-uncapped-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => "2026-07-10T00:00:00.000Z",
  });
  try {
    await db.run(
      "INSERT INTO sessions (id, status) VALUES ('cap-a','completed')"
    );
    await db.run(
      `INSERT INTO events (id, session_id, event_type, created_at)
       VALUES ${eventValues("cap-a", 5)}`
    );

    const [session] = await db.syncSource.loadSyncedSessions(
      ["cap-a"],
      emptyAttributionCache()
    );

    assert.equal(session?.events.length, 5);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5407: a non-integer cap degrades to the unbounded read, never to a short LIMIT", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5407-event-badcap-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => "2026-07-10T00:00:00.000Z",
  });
  try {
    await db.run(
      "INSERT INTO sessions (id, status) VALUES ('cap-a','completed')"
    );
    await db.run(
      `INSERT INTO events (id, session_id, event_type, created_at)
       VALUES ${eventValues("cap-a", 5)}`
    );

    const [session] = await db.syncSource.loadSyncedSessions(
      ["cap-a"],
      emptyAttributionCache(),
      { eventRowCap: Number.NaN }
    );

    assert.equal(session?.events.length, 5);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5407: the detail read asks for one row past the shared cloud ceiling", async () => {
  const seen: SeenLoad = {};
  await getSharedAgentSessionDetail(
    fakeSource(syncedSession(1), seen),
    SESSION_ID
  );
  assert.equal(seen.options?.eventRowCap, SESSION_DETAIL_EVENT_MAX_ROWS);
});

test("ISS-5407: a stream past the ceiling serves the prefix and flags eventsTruncated", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS + 1), seen),
    SESSION_ID
  );

  assert.ok(detail);
  assert.equal(detail.events.length, SESSION_DETAIL_EVENT_MAX_ROWS);
  assert.equal(detail.eventsTruncated, true);

  assert.equal(
    projectedEventRowCount(detail.turnItems),
    SESSION_DETAIL_EVENT_MAX_ROWS
  );
});

test("ISS-5407: a stream exactly at the ceiling is complete — eventsTruncated stays absent", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS), seen),
    SESSION_ID
  );

  assert.ok(detail);
  assert.equal(detail.events.length, SESSION_DETAIL_EVENT_MAX_ROWS);

  assert.equal(
    Object.hasOwn(detail, "eventsTruncated"),
    false,
    "eventsTruncated is omitted, not false"
  );
});

const MEASURED_SCALARS = { autonomy: 41, steeringEpisodes: 4 } as const;

test("ISS-5636: a truncated read flags a hook-only session's event-folded scalars", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(
      syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS + 1, MEASURED_SCALARS),
      seen
    ),
    SESSION_ID
  );

  assert.ok(detail);

  assert.equal(detail.autonomyTruncated, true);
  assert.equal(detail.steeringEpisodesTruncated, true);
});

test("ISS-5636: a headless session's fixed steer count is not flagged by a truncated read", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(
      syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS + 1, {
        ...MEASURED_SCALARS,

        steeringEpisodes: 0,

        metadata: { entrypoint: "sdk-cli" },
      }),
      seen
    ),
    SESSION_ID
  );

  assert.ok(detail);
  assert.equal(detail.eventsTruncated, true);
  assert.equal(
    Object.hasOwn(detail, "steeringEpisodesTruncated"),
    false,
    "a construction-fixed steer count is not a prefix count"
  );

  assert.equal(detail.autonomyTruncated, true);
});

test("ISS-5636: a transcript-backed steer count is not flagged by a truncated read", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(
      syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS + 1, {
        ...MEASURED_SCALARS,

        metadata: {
          messages: [{ role: "human", timestamp: "2026-07-10T00:00:00.000Z" }],
        },
      }),
      seen
    ),
    SESSION_ID
  );

  assert.ok(detail);
  assert.equal(detail.eventsTruncated, true);
  assert.equal(
    Object.hasOwn(detail, "steeringEpisodesTruncated"),
    false,
    "a count folded from the whole message stream is not a prefix count"
  );
});

test("ISS-5636: a scalar the producer never resolved is not qualified", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(
      syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS + 1, {
        autonomy: null,
        steeringEpisodes: null,
      }),
      seen
    ),
    SESSION_ID
  );

  assert.ok(detail);

  assert.equal(Object.hasOwn(detail, "autonomyTruncated"), false);
  assert.equal(Object.hasOwn(detail, "steeringEpisodesTruncated"), false);
});

test("ISS-5636: a complete read omits both scalar flags rather than serializing false", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(
      syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS, MEASURED_SCALARS),
      seen
    ),
    SESSION_ID
  );

  assert.ok(detail);
  assert.equal(
    Object.hasOwn(detail, "autonomyTruncated"),
    false,
    "autonomyTruncated is omitted, not false"
  );
  assert.equal(
    Object.hasOwn(detail, "steeringEpisodesTruncated"),
    false,
    "steeringEpisodesTruncated is omitted, not false"
  );
});

test("ISS-5407: a bounded read reads lastActivityAt from the stored column, not the prefix max", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5407-last-activity-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => "2026-07-10T00:00:00.000Z",
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, status, started_at, last_activity_at)
       VALUES ('cap-a','running','${SESSION_STARTED_AT}','${LAST_EVENT_AT}')`
    );
    await db.run(
      `INSERT INTO events (id, session_id, event_type, created_at)
       VALUES ${eventValues("cap-a", 5)}`
    );

    const [capped] = await db.syncSource.loadSyncedSessions(
      ["cap-a"],
      emptyAttributionCache(),
      { eventRowCap: 2 }
    );
    const [uncapped] = await db.syncSource.loadSyncedSessions(
      ["cap-a"],
      emptyAttributionCache()
    );

    assert.equal(capped?.events.length, 3, "the read really was bounded");
    assert.equal(capped?.lastActivityAt, LAST_EVENT_AT);
    assert.equal(uncapped?.lastActivityAt, LAST_EVENT_AT);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5407: a bounded read that did NOT hit its limit keeps the event derivation", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5407-under-limit-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => "2026-07-10T00:00:00.000Z",
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, status, started_at, last_activity_at)
       VALUES ('cap-a','running','${SESSION_STARTED_AT}','2026-07-11T00:00:00.000Z')`
    );
    await db.run(
      `INSERT INTO events (id, session_id, event_type, created_at)
       VALUES ${eventValues("cap-a", 5)}`
    );

    const [session] = await db.syncSource.loadSyncedSessions(
      ["cap-a"],
      emptyAttributionCache(),
      { eventRowCap: 50 }
    );

    assert.equal(session?.events.length, 5, "the read came in under its limit");
    assert.equal(session?.lastActivityAt, LAST_EVENT_AT);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5407: a truncated still-running detail keeps a lastActivityAt past its last served event", async () => {
  const seen: SeenLoad = {};

  const session = syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS + 1, {
    endedAt: null,
    lastActivityAt: WHOLE_RUN_LAST_ACTIVITY_AT,
  });
  const detail = await getSharedAgentSessionDetail(
    fakeSource(session, seen),
    SESSION_ID
  );

  assert.ok(detail);
  assert.equal(detail.eventsTruncated, true);
  const lastServedAt = detail.events.at(-1)?.createdAt;
  assert.ok(lastServedAt, "the prefix has a last row to compare against");
  assert.ok(
    detail.lastActivityAt.getTime() > new Date(lastServedAt).getTime(),
    "lastActivityAt outlives the last plotted event, so the axis has room to widen"
  );
});

test("ISS-5407: the SQL event-count aggregate matches the in-memory tool/error predicates", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5407-event-counts-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => "2026-07-10T00:00:00.000Z",
  });
  try {
    await db.run(
      "INSERT INTO sessions (id, status) VALUES ('cap-a','completed'), ('cap-b','completed')"
    );

    await db.run(
      `INSERT INTO events (id, session_id, event_type, tool_name, created_at) VALUES
        ('a1','cap-a','tool_error','Bash','2026-07-10T00:00:01.000Z'),
        ('a2','cap-a','user','Read','2026-07-10T00:00:02.000Z'),
        ('a3','cap-a','Failure',NULL,'2026-07-10T00:00:03.000Z'),
        ('a4','cap-a','user','','2026-07-10T00:00:04.000Z'),
        ('a5','cap-a','assistant',NULL,'2026-07-10T00:00:05.000Z'),
        ('b1','cap-b','tool_use','Edit','2026-07-10T00:00:06.000Z')`
    );

    const counts = await db.syncSource.loadSessionEventCounts?.([
      "cap-a",
      "cap-b",
    ]);

    assert.deepEqual(counts?.get("cap-a"), { toolUseCount: 2, errorCount: 2 });
    assert.deepEqual(counts?.get("cap-b"), { toolUseCount: 1, errorCount: 0 });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5407: a truncated detail reports whole-run event counts, not the prefix fold", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS + 1), seen, {
      toolUseCount: 12_345,
      errorCount: 67,
    }),
    SESSION_ID
  );

  assert.ok(detail);
  assert.equal(detail.eventsTruncated, true);

  assert.equal(detail.toolUseCount, 12_345);
  assert.equal(detail.toolCallsTotal, 12_345);
  assert.equal(detail.errorCount, 67);
  assert.deepEqual(seen.countIdRequests, [[SESSION_ID]]);
});

test("ISS-5407: a complete detail never pays for the aggregate — counts stay on the loaded fold", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(syncedSession(3), seen, { toolUseCount: 999, errorCount: 999 }),
    SESSION_ID
  );

  assert.ok(detail);

  assert.equal(seen.countIdRequests, undefined);
  assert.equal(detail.toolUseCount, 3);
  assert.equal(detail.toolCallsTotal, 3);
  assert.equal(detail.errorCount, 3);
});

test("ISS-5407: a source with no aggregate leaves the counts on their loaded-row basis", async () => {
  const seen: SeenLoad = {};
  const source = fakeSource(
    syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS + 1),
    seen
  ) as AgentSessionSyncSource & { loadSessionEventCounts?: unknown };

  source.loadSessionEventCounts = undefined;

  const detail = await getSharedAgentSessionDetail(source, SESSION_ID);

  assert.ok(detail);
  assert.equal(detail.eventsTruncated, true);
  assert.equal(detail.toolUseCount, SESSION_DETAIL_EVENT_MAX_ROWS);
  assert.equal(detail.errorCount, SESSION_DETAIL_EVENT_MAX_ROWS);
});

const TOKEN_EVENT_COST_POINTS: TokenEventCostPoint[] = [
  { tMs: Date.UTC(2026, 6, 10, 0, 0, 0, 100), costUsd: 0.01 },
  {
    tMs: Date.UTC(2026, 6, 10, 0, 0, 0, 200),
    costUsd: 0.02,
    agentExternalId: "agent-1",
  },
];

test("ISS-9857: a truncated detail carries the producer's token cost points for a client re-projection", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(
      syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS + 1),
      seen,
      undefined,
      TOKEN_EVENT_COST_POINTS
    ),
    SESSION_ID
  );

  assert.ok(detail);
  assert.equal(detail.eventsTruncated, true);

  // same projector `turnItems` came from; these points are what it prices that
  // union with once it holds the whole stream.
  assert.deepEqual(detail.tokenEventCostPoints, TOKEN_EVENT_COST_POINTS);
});

test("ISS-9857: a complete detail omits tokenEventCostPoints — no client re-projects it", async () => {
  const seen: SeenLoad = {};
  const detail = await getSharedAgentSessionDetail(
    fakeSource(
      syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS),
      seen,
      undefined,
      TOKEN_EVENT_COST_POINTS
    ),
    SESSION_ID
  );

  assert.ok(detail);
  assert.equal(Object.hasOwn(detail, "eventsTruncated"), false);
  assert.equal(
    Object.hasOwn(detail, "tokenEventCostPoints"),
    false,
    "the key is absent, not an empty or serialized-undefined value"
  );
});

/** Turns the projection attributed a cost to. */
function pricedTurnCount(detail: { turnItems?: TurnItem[] }): number {
  return (detail.turnItems ?? []).filter(
    (item) => "costDelta" in item && item.costDelta !== undefined
  ).length;
}

test("ISS-14591: a truncated detail prices no turn, because its last turns would wear spend from events past the prefix", async () => {
  const truncated = await getSharedAgentSessionDetail(
    fakeSource(
      syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS + 1),
      {},
      undefined,
      TOKEN_EVENT_COST_POINTS
    ),
    SESSION_ID
  );
  const complete = await getSharedAgentSessionDetail(
    fakeSource(
      syncedSession(SESSION_DETAIL_EVENT_MAX_ROWS),
      {},
      undefined,
      TOKEN_EVENT_COST_POINTS
    ),
    SESSION_ID
  );

  assert.ok(truncated && complete);
  assert.equal(pricedTurnCount(truncated), 0);
  assert.ok(pricedTurnCount(complete) > 0);
});
