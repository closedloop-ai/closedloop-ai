import assert from "node:assert/strict";
import { test } from "vitest";
import { SessionListCursorSortKey } from "../src/main/agent-sync/agent-session-read-model.js";
import {
  sweepExpiredSessions,
  sweepOrphanedSessions,
} from "../src/main/database/session-maintenance.js";
import { chunkWatermark } from "../src/main/database/session-sync-watermark.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import { healSessionLastActivityAtFloor } from "../src/main/database/token-cost-maintenance.js";
import { openTestPrisma } from "./prisma-test-utils.js";

import {
  FRESH_UPDATED_AT,
  getAgent,
  getSession,
  NOW,
  STALE_UPDATED_AT,
  type Store,
  seedAgent,
  seedAgentEvent,
  seedSession,
} from "./session-sweep-fixtures.js";

test("sweepOrphanedSessions declares stale active sessions inactive and completes their running agents", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "stale", "active", STALE_UPDATED_AT);
    await seedAgent(
      store,
      "stale-running",
      "stale",
      "running",
      STALE_UPDATED_AT
    );
    await seedAgent(store, "stale-done", "stale", "completed");
    await seedSession(store, "fresh", "active", FRESH_UPDATED_AT);
    await seedAgent(store, "fresh-running", "fresh", "running");
    await seedSession(store, "terminal", "inactive", STALE_UPDATED_AT);

    const { swept } = await sweepOrphanedSessions(prisma, NOW);
    assert.equal(swept, 1);

    const stale = await getSession(store, "stale");
    assert.equal(stale?.status, "inactive");
    assert.equal(stale?.ended_at, STALE_UPDATED_AT);
    assert.notEqual(stale?.ended_at, NOW);
    assert.equal(stale?.updated_at, NOW);

    const staleRunning = await getAgent(store, "stale-running");
    assert.equal(staleRunning?.status, "completed");
    assert.equal(staleRunning?.ended_at, STALE_UPDATED_AT);
    assert.notEqual(staleRunning?.ended_at, NOW);
    const staleDone = await getAgent(store, "stale-done");
    assert.equal(staleDone?.status, "completed");
    assert.equal(staleDone?.ended_at, null);

    const fresh = await getSession(store, "fresh");
    assert.equal(fresh?.status, "active");
    const freshRunning = await getAgent(store, "fresh-running");
    assert.equal(freshRunning?.status, "running");

    const terminal = await getSession(store, "terminal");
    assert.equal(terminal?.status, "inactive");
  } finally {
    await close();
  }
});

test("sweepOrphanedSessions declares an error-ending stale session error and fails its main agent (ISS-4586)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "errored",
      "active",
      STALE_UPDATED_AT,
      STALE_UPDATED_AT,
      null,
      1
    );
    await seedAgent(
      store,
      "errored-main",
      "errored",
      "working",
      STALE_UPDATED_AT,
      "main"
    );
    await seedAgent(
      store,
      "errored-sub",
      "errored",
      "running",
      STALE_UPDATED_AT
    );
    await seedSession(store, "quiet", "active", STALE_UPDATED_AT);
    await seedAgent(
      store,
      "quiet-main",
      "quiet",
      "working",
      STALE_UPDATED_AT,
      "main"
    );

    const { swept } = await sweepOrphanedSessions(prisma, NOW);
    assert.equal(swept, 2);

    assert.equal((await getSession(store, "errored"))?.status, "error");
    assert.equal((await getAgent(store, "errored-main"))?.status, "error");
    assert.equal((await getAgent(store, "errored-sub"))?.status, "completed");

    assert.equal((await getSession(store, "quiet"))?.status, "inactive");
    assert.equal((await getAgent(store, "quiet-main"))?.status, "completed");
  } finally {
    await close();
  }
});

test("sweepOrphanedSessions stamps ended_at = last activity, not the sweep time N hours later (FEA-3580)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const STARTED_AT = "2026-06-22T05:00:00.000Z";
    const LAST_ACTIVITY = "2026-06-22T05:02:00.000Z";
    await seedSession(
      store,
      "abandoned",
      "active",
      STALE_UPDATED_AT,
      LAST_ACTIVITY,
      STARTED_AT
    );

    const { swept } = await sweepOrphanedSessions(prisma, NOW);
    assert.equal(swept, 1);

    const session = await getSession(store, "abandoned");
    assert.equal(session?.status, "inactive");
    assert.equal(session?.ended_at, LAST_ACTIVITY);
    assert.notEqual(session?.ended_at, NOW);

    const realDurationMs =
      new Date(LAST_ACTIVITY).valueOf() - new Date(STARTED_AT).valueOf();
    const inflatedDurationMs =
      new Date(NOW).valueOf() - new Date(STARTED_AT).valueOf();
    const derivedDurationMs =
      new Date(session?.ended_at ?? 0).valueOf() -
      new Date(session?.started_at ?? 0).valueOf();
    assert.equal(derivedDurationMs, realDurationMs);
    assert.equal(derivedDurationMs, 2 * 60_000);
    assert.notEqual(derivedDurationMs, inflatedDurationMs);
    assert.equal(inflatedDurationMs, 7 * 60 * 60_000);
  } finally {
    await close();
  }
});

test("sweepOrphanedSessions stamps a swept AGENT's ended_at = its last event time, not the sweep time (FEA-3266)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const STARTED_AT = "2026-06-22T05:00:00.000Z";
    const LAST_EVENT = "2026-06-22T05:02:00.000Z";
    await seedSession(store, "abandoned", "active", STALE_UPDATED_AT);
    await seedAgent(store, "worker", "abandoned", "running", STARTED_AT);
    await seedAgentEvent(store, "ev-1", "abandoned", "worker", STARTED_AT);
    await seedAgentEvent(store, "ev-2", "abandoned", "worker", LAST_EVENT);

    const { swept } = await sweepOrphanedSessions(prisma, NOW);
    assert.equal(swept, 1);

    const agent = await getAgent(store, "worker");
    assert.equal(agent?.status, "completed");
    assert.equal(agent?.ended_at, LAST_EVENT);
    assert.notEqual(agent?.ended_at, NOW);
    assert.equal(agent?.updated_at, NOW);

    const realDurationMs =
      new Date(LAST_EVENT).valueOf() - new Date(STARTED_AT).valueOf();
    const derivedDurationMs =
      new Date(agent?.ended_at ?? 0).valueOf() - new Date(STARTED_AT).valueOf();
    assert.equal(derivedDurationMs, realDurationMs);
    assert.equal(derivedDurationMs, 2 * 60_000);
  } finally {
    await close();
  }
});

test("sweepOrphanedSessions returns 0 and writes nothing when no session is stale", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "fresh", "active", FRESH_UPDATED_AT);
    await seedAgent(store, "fresh-running", "fresh", "running");

    const { swept } = await sweepOrphanedSessions(prisma, NOW);
    assert.equal(swept, 0);

    const fresh = await getSession(store, "fresh");
    assert.equal(fresh?.status, "active");
    const freshRunning = await getAgent(store, "fresh-running");
    assert.equal(freshRunning?.status, "running");
  } finally {
    await close();
  }
});

const EXPIRED_ACTIVITY = "2026-01-01T00:00:00.000Z";
const RECENT_ACTIVITY = "2026-06-20T00:00:00.000Z";

async function seedSessionWithActivity(
  store: Store,
  id: string,
  status: string,
  lastActivityAt: string
): Promise<void> {
  await store.query(
    "INSERT INTO sessions (id, status, last_activity_at, data_revision) VALUES ($1, $2, $3, $4)",
    [id, status, lastActivityAt, 1]
  );
}

async function seedEvent(
  store: Store,
  id: string,
  sessionId: string
): Promise<void> {
  await store.query(
    "INSERT INTO events (id, session_id, event_type, data) VALUES ($1, $2, $3, $4)",
    [id, sessionId, "UserPromptSubmit", "secret transcript"]
  );
}

async function seedTokenUsage(store: Store, sessionId: string): Promise<void> {
  await store.query(
    "INSERT INTO token_usage (session_id, model) VALUES ($1, $2)",
    [sessionId, "claude-opus-4-8"]
  );
}

async function seedTokenEvent(store: Store, sessionId: string): Promise<void> {
  await store.query(
    "INSERT INTO token_events (session_id, model, created_at) VALUES ($1, $2, $3)",
    [sessionId, "claude-opus-4-8", EXPIRED_ACTIVITY]
  );
}

async function seedSessionAnalytics(
  store: Store,
  sessionId: string
): Promise<void> {
  await store.query(
    "INSERT INTO session_analytics (session_id, started_at, est_cost) VALUES ($1, $2, $3)",
    [sessionId, EXPIRED_ACTIVITY, 1.23]
  );
  await store.query(
    "INSERT INTO agent_component_session_usage (session_id, component_kind, component_key) VALUES ($1, $2, $3)",
    [sessionId, "tool", "Bash"]
  );
  await store.query(
    "INSERT INTO session_activity_metrics (session_id, autonomy_band, length_band, version) VALUES ($1, $2, $3, $4)",
    [sessionId, "mixed", "short", 4]
  );
}

async function seedTurnBucket(store: Store, sessionId: string): Promise<void> {
  await store.query(
    "INSERT INTO session_turn_bucket (session_id, ts, turn_kind, turn_count) VALUES ($1, $2, $3, $4)",
    [sessionId, EXPIRED_ACTIVITY, "human", 3]
  );
}

async function seedPullRequest(
  store: Store,
  id: string,
  sessionId: string
): Promise<void> {
  await store.query(
    "INSERT INTO pull_requests (id, session_id, pr_url, repo_full_name) VALUES ($1, $2, $3, $4)",
    [id, sessionId, "https://github.com/acme/repo/pull/1", "acme/repo"]
  );
}

async function seedClaudeCodeSessionIdentity(
  store: Store,
  sessionId: string
): Promise<void> {
  await store.query(
    `INSERT INTO claude_code_session_identity (session_id, observed_at, organization_id, user_account_uuid)
     VALUES ($1, $2, $3, $4)`,
    [sessionId, EXPIRED_ACTIVITY, "org_retention", "acct_retention"]
  );
}

async function countBySession(
  store: Store,
  table: string,
  sessionId: string
): Promise<number> {
  const result = await store.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ${table} WHERE session_id = $1`,
    [sessionId]
  );
  return Number(result.rows[0]?.n ?? 0);
}

test("sweepExpiredSessions purges terminal sessions past the retention window and their child rows", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSessionWithActivity(store, "old", "inactive", EXPIRED_ACTIVITY);
    await seedAgent(store, "old-agent", "old", "completed");
    await seedEvent(store, "old-event", "old");
    await seedTokenUsage(store, "old");
    await seedTokenEvent(store, "old");
    await seedSessionAnalytics(store, "old");
    await seedTurnBucket(store, "old");
    await seedPullRequest(store, "old-pr", "old");
    await seedClaudeCodeSessionIdentity(store, "old");

    await seedSessionWithActivity(
      store,
      "old-active",
      "active",
      EXPIRED_ACTIVITY
    );
    await seedSessionWithActivity(store, "recent", "error", RECENT_ACTIVITY);
    await seedEvent(store, "recent-event", "recent");
    await seedClaudeCodeSessionIdentity(store, "recent");

    const { purged } = await sweepExpiredSessions(prisma, NOW);
    assert.equal(purged, 1);

    assert.equal(await getSession(store, "old"), undefined);
    assert.equal(await getAgent(store, "old-agent"), undefined);
    assert.equal(await countBySession(store, "events", "old"), 0);
    assert.equal(await countBySession(store, "token_usage", "old"), 0);
    assert.equal(await countBySession(store, "token_events", "old"), 0);
    assert.equal(await countBySession(store, "session_analytics", "old"), 0);
    assert.equal(
      await countBySession(store, "agent_component_session_usage", "old"),
      0
    );
    assert.equal(
      await countBySession(store, "session_activity_metrics", "old"),
      0
    );
    assert.equal(await countBySession(store, "session_turn_bucket", "old"), 0);
    assert.equal(await countBySession(store, "pull_requests", "old"), 0);
    assert.equal(
      await countBySession(store, "claude_code_session_identity", "old"),
      0
    );

    assert.equal((await getSession(store, "old-active"))?.status, "active");
    assert.equal((await getSession(store, "recent"))?.status, "error");
    assert.equal(await countBySession(store, "events", "recent"), 1);
    assert.equal(
      await countBySession(store, "claude_code_session_identity", "recent"),
      1
    );
  } finally {
    await close();
  }
});

test("sweepExpiredSessions returns 0 and writes nothing when no session is past the window", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSessionWithActivity(store, "recent", "inactive", RECENT_ACTIVITY);
    await seedEvent(store, "recent-event", "recent");

    const { purged } = await sweepExpiredSessions(prisma, NOW);
    assert.equal(purged, 0);

    assert.equal((await getSession(store, "recent"))?.status, "inactive");
    assert.equal(await countBySession(store, "events", "recent"), 1);
  } finally {
    await close();
  }
});

test("sweepExpiredSessions honors a custom retention window", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSessionWithActivity(store, "recent", "inactive", RECENT_ACTIVITY);

    assert.equal((await sweepExpiredSessions(prisma, NOW, 90)).purged, 0);
    assert.equal((await getSession(store, "recent"))?.status, "inactive");

    assert.equal((await sweepExpiredSessions(prisma, NOW, 1)).purged, 1);
    assert.equal(await getSession(store, "recent"), undefined);
  } finally {
    await close();
  }
});

const HEAL_STARTED_AT = "2026-06-22T01:00:00.000Z";
const HEAL_BAD_ACTIVITY = "2026-06-21T23:00:00.000Z";
const noopLog = () => {};
const ISO_T_FORM_RE = /^\d{4}-\d{2}-\d{2}T.*Z$/;

test("healSessionLastActivityAtFloor floors violations, bumps every non-active row, and converges (FEA-3591)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const OLD_UPDATED = "2026-06-20T00:00:00.000Z";
    for (const [id, status] of [
      ["bad-inactive", "inactive"],
      ["bad-error", "error"],
      ["bad-active", "active"],
      ["bad-waiting", "waiting"],
    ] as const) {
      await seedSession(
        store,
        id,
        status,
        OLD_UPDATED,
        HEAL_BAD_ACTIVITY,
        HEAL_STARTED_AT
      );
    }
    await seedSession(
      store,
      "clean-inactive",
      "inactive",
      OLD_UPDATED,
      "2026-06-22T02:00:00.000Z",
      HEAL_STARTED_AT
    );

    const logs: string[] = [];
    const result = await healSessionLastActivityAtFloor(prisma, NOW, (m) =>
      logs.push(m)
    );
    assert.deepEqual(result, { healed: 4, failedChunks: 0 });
    assert.equal(logs.length, 0);

    for (const id of [
      "bad-inactive",
      "bad-error",
      "bad-active",
      "bad-waiting",
    ]) {
      const row = await getSession(store, id);
      assert.equal(row?.last_activity_at, HEAL_STARTED_AT, id);
    }
    const clean = await getSession(store, "clean-inactive");
    assert.equal(clean?.last_activity_at, "2026-06-22T02:00:00.000Z");
    assert.equal(clean?.updated_at, OLD_UPDATED);

    const watermark = chunkWatermark(NOW, 0);
    for (const id of ["bad-inactive", "bad-error", "bad-waiting"]) {
      const row = await getSession(store, id);
      assert.equal(row?.updated_at, watermark, id);
    }
    assert.equal(
      (await getSession(store, "bad-active"))?.updated_at,
      OLD_UPDATED
    );

    const source = createSqliteSessionSyncSource(prisma);
    const cursorIds = (await source.listUpdatedSessionCursorRows(NOW, [])).map(
      (r) => r.id
    );
    assert.deepEqual([...cursorIds].sort(), [
      "bad-error",
      "bad-inactive",
      "bad-waiting",
    ]);

    const excludedTwo = (
      await source.listUpdatedSessionCursorRows(NOW, [
        "bad-inactive",
        "bad-waiting",
      ])
    )
      .map((r) => r.id)
      .sort();
    assert.deepEqual(
      excludedTwo,
      ["bad-error"],
      "observed ids at the top timestamp are excluded; the rest are still selected"
    );

    const again = await healSessionLastActivityAtFloor(prisma, NOW, (m) =>
      logs.push(m)
    );
    assert.deepEqual(again, { healed: 0, failedChunks: 0 });
    assert.equal(
      (await getSession(store, "bad-inactive"))?.updated_at,
      watermark
    );
    assert.equal(
      (await getSession(store, "bad-active"))?.updated_at,
      OLD_UPDATED
    );
  } finally {
    await close();
  }
});

test("heal leaves a stale active sweep-eligible; the orphan sweep then stamps the HEALED ended_at (FEA-3591)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "stale-bad-active",
      "active",
      STALE_UPDATED_AT,
      HEAL_BAD_ACTIVITY,
      HEAL_STARTED_AT
    );

    const { healed } = await healSessionLastActivityAtFloor(
      prisma,
      NOW,
      noopLog
    );
    assert.equal(healed, 1);
    const afterHeal = await getSession(store, "stale-bad-active");
    assert.equal(afterHeal?.last_activity_at, HEAL_STARTED_AT);
    assert.equal(afterHeal?.updated_at, STALE_UPDATED_AT);

    const { swept } = await sweepOrphanedSessions(prisma, NOW);
    assert.equal(swept, 1);
    const afterSweep = await getSession(store, "stale-bad-active");
    assert.equal(afterSweep?.status, "inactive");
    assert.equal(afterSweep?.ended_at, HEAL_STARTED_AT);
    assert.ok(
      (afterSweep?.ended_at ?? "") >= (afterSweep?.started_at ?? ""),
      "swept ended_at must not precede started_at"
    );
    assert.equal(afterSweep?.updated_at, NOW);
  } finally {
    await close();
  }
});

test("heal before the retention sweep rescues a row whose corrupted activity looked purge-eligible (FEA-3591)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "purge-race",
      "inactive",
      "2026-04-15T00:00:00.000Z",
      "2026-03-01T00:00:00.000Z",
      "2026-04-15T10:00:00.000Z"
    );

    const { healed } = await healSessionLastActivityAtFloor(
      prisma,
      NOW,
      noopLog
    );
    assert.equal(healed, 1);

    const { purged } = await sweepExpiredSessions(prisma, NOW);
    assert.equal(purged, 0);
    const row = await getSession(store, "purge-race");
    assert.equal(row?.status, "inactive");
    assert.equal(row?.last_activity_at, "2026-04-15T10:00:00.000Z");
  } finally {
    await close();
  }
});

test("multi-chunk heal stamps strictly-increasing per-chunk watermarks (FEA-3591/FEA-3485)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    for (const id of ["chunk-a", "chunk-b", "chunk-c"]) {
      await seedSession(
        store,
        id,
        "inactive",
        "2026-06-20T00:00:00.000Z",
        HEAL_BAD_ACTIVITY,
        HEAL_STARTED_AT
      );
    }

    const { healed } = await healSessionLastActivityAtFloor(
      prisma,
      NOW,
      noopLog,
      1
    );
    assert.equal(healed, 3);

    const stamps: string[] = [];
    for (const id of ["chunk-a", "chunk-b", "chunk-c"]) {
      const row = await getSession(store, id);
      assert.equal(row?.last_activity_at, HEAL_STARTED_AT, id);
      stamps.push(row?.updated_at ?? "");
    }
    assert.deepEqual([...stamps].sort(), [
      chunkWatermark(NOW, 0),
      chunkWatermark(NOW, 1),
      chunkWatermark(NOW, 2),
    ]);
    for (const stamp of stamps) {
      assert.match(stamp, ISO_T_FORM_RE);
    }
  } finally {
    await close();
  }
});

test("heal repairs epoch defaults and derives from events when they exist (FEA-3591)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "epoch-default",
      "inactive",
      "2026-06-20T00:00:00.000Z",
      "1970-01-01T00:00:00.000Z",
      HEAL_STARTED_AT
    );
    await seedSession(
      store,
      "with-events",
      "inactive",
      "2026-06-20T00:00:00.000Z",
      HEAL_BAD_ACTIVITY,
      HEAL_STARTED_AT
    );
    await store.query(
      "INSERT INTO events (id, session_id, event_type, created_at) VALUES ($1, $2, $3, $4)",
      ["ev-post-start", "with-events", "ToolUse", "2026-06-22T03:00:00.000Z"]
    );

    const { healed } = await healSessionLastActivityAtFloor(
      prisma,
      NOW,
      noopLog
    );
    assert.equal(healed, 2);
    assert.equal(
      (await getSession(store, "epoch-default"))?.last_activity_at,
      HEAL_STARTED_AT
    );
    assert.equal(
      (await getSession(store, "with-events"))?.last_activity_at,
      "2026-06-22T03:00:00.000Z"
    );
  } finally {
    await close();
  }
});

test("heal now repairs a not-yet-normalized offset-form started_at, and still defers a legacy-mode one (ISS-5497)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "offset-form",
      "inactive",
      "2026-06-20T00:00:00.000Z",
      "2026-06-17T00:00:00.000Z",
      "2026-06-18T10:00:00+02:00"
    );
    await seedSession(
      store,
      "space-form",
      "inactive",
      "2026-06-20T00:00:00.000Z",
      "2026-06-17T00:00:00.000Z",
      "2026-06-18 10:00:00"
    );

    const { healed } = await healSessionLastActivityAtFloor(
      prisma,
      NOW,
      noopLog
    );
    assert.equal(healed, 1);

    const repaired = await getSession(store, "offset-form");
    assert.equal(repaired?.last_activity_at, "2026-06-18T08:00:00.000Z");
    assert.equal(repaired?.updated_at, chunkWatermark(NOW, 0));

    const deferred = await getSession(store, "space-form");
    assert.equal(deferred?.last_activity_at, "2026-06-17T00:00:00.000Z");
    assert.equal(deferred?.updated_at, "2026-06-20T00:00:00.000Z");
  } finally {
    await close();
  }
});

test("healed activity re-enters the Sessions list date window (FEA-3591 / FEA-2180)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "window-reentry",
      "inactive",
      "2026-06-20T00:00:00.000Z",
      HEAL_BAD_ACTIVITY,
      HEAL_STARTED_AT
    );
    const source = createSqliteSessionSyncSource(prisma);
    const pageRequest = {
      limit: 10,
      offset: 0,
      sortBy: SessionListCursorSortKey.LastActivity,
      sortDir: "desc" as const,
      startDate: new Date("2026-06-22T00:00:00.000Z"),
      endDate: new Date("2026-06-23T00:00:00.000Z"),
    };

    const before = await source.listSessionCursorPage(pageRequest);
    assert.equal(before.rows.length, 0);

    const { healed } = await healSessionLastActivityAtFloor(
      prisma,
      NOW,
      noopLog
    );
    assert.equal(healed, 1);

    const after = await source.listSessionCursorPage(pageRequest);
    assert.deepEqual(
      after.rows.map((r) => r.id),
      ["window-reentry"]
    );
  } finally {
    await close();
  }
});
