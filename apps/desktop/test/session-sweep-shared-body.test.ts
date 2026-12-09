import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import {
  DESKTOP_AGENT_STATUS,
  EVENT_INSERT_PARAM_CAP,
} from "../src/main/database/db-constants.js";
import { createSqliteLifecycle } from "../src/main/database/live-hook.js";
import { createSqliteTokenUsageStore } from "../src/main/database/read-stores.js";
import {
  SWEEP_ID_CHUNK,
  sweepOrphanedSessions,
  sweepStaleActiveSessions,
} from "../src/main/database/session-maintenance.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import {
  countByStatus,
  countMissingEndedAt,
  getAgent,
  getSession,
  NOW,
  recordBoundParams,
  type SeedAgentRow,
  type SeedSessionRow,
  STALE_UPDATED_AT,
  seedAgent,
  seedAgentEvent,
  seedAgents,
  seedSession,
  seedSessions,
} from "./session-sweep-fixtures.js";

test("sweepStaleActiveSessions excludes the in-flight session and anchors ended_at to last activity (ISS-5182)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const LAST_ACTIVITY = "2026-06-22T07:30:00.000Z";
    await seedSession(store, "in-flight", "active", STALE_UPDATED_AT);
    await seedSession(store, "peer", "active", STALE_UPDATED_AT, LAST_ACTIVITY);

    const result = await prisma.write((client) =>
      client.$transaction((tx) =>
        sweepStaleActiveSessions(tx, {
          excludeSessionId: "in-flight",
          now: NOW,
        })
      )
    );
    assert.equal(result.swept, 1, "only the peer is swept");
    assert.equal(result.heldBack, 0, "both rows are canonical");

    const inFlight = await getSession(store, "in-flight");
    assert.equal(inFlight?.status, "active", "the in-flight session survives");
    assert.equal(inFlight?.ended_at, null);

    const peer = await getSession(store, "peer");
    assert.equal(peer?.status, "inactive");
    assert.equal(peer?.ended_at, LAST_ACTIVITY);
    assert.notEqual(peer?.ended_at, NOW);
    assert.equal(peer?.updated_at, NOW, "updated_at still marks the sweep");
  } finally {
    await close();
  }
});

test("ISS-5182: the live SessionStart hook sweeps a stale peer to its last activity", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const PEER_STARTED = "2026-06-22T07:00:00.000Z";
    const PEER_LAST_ACTIVITY = "2026-06-22T07:30:00.000Z";
    await seedSession(
      store,
      "peer",
      "active",
      STALE_UPDATED_AT,
      PEER_LAST_ACTIVITY,
      PEER_STARTED
    );
    await seedAgent(
      store,
      "peer-main",
      "peer",
      "working",
      PEER_STARTED,
      "main"
    );

    const lifecycle = createSqliteLifecycle(
      prisma,
      createSqliteTokenUsageStore(prisma),
      {
        detectBillingMode: () => "unknown",
        log: () => undefined,
        now: () => NOW,
      }
    );
    const processed = await lifecycle.processEvent(
      "SessionStart",
      { session_id: "in-flight", cwd: "/tmp/iss5182" },
      "claude"
    );
    assert.equal(processed, true, "the hook transaction committed");

    const peer = await getSession(store, "peer");
    assert.equal(peer?.status, "inactive");
    assert.equal(peer?.ended_at, PEER_LAST_ACTIVITY);
    assert.notEqual(peer?.ended_at, NOW);

    const inFlight = await getSession(store, "in-flight");
    assert.equal(inFlight?.status, "active");
    assert.equal(inFlight?.ended_at, null);
  } finally {
    await close();
  }
});

test("ISS-5182: a swept row with pre-start activity is floored to started_at, not back-dated", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const STARTED = "2026-06-22T07:00:00.000Z";
    const PRE_START_ACTIVITY = "2026-06-22T06:00:00.000Z";
    await seedSession(
      store,
      "unhealed",
      "active",
      STALE_UPDATED_AT,
      PRE_START_ACTIVITY,
      STARTED
    );
    await seedAgent(store, "unhealed-main", "unhealed", "running", STARTED);
    await seedAgentEvent(
      store,
      "ev-pre",
      "unhealed",
      "unhealed-main",
      PRE_START_ACTIVITY
    );

    await prisma.write((client) =>
      client.$transaction((tx) => sweepStaleActiveSessions(tx, { now: NOW }))
    );

    const session = await getSession(store, "unhealed");
    assert.equal(
      session?.ended_at,
      STARTED,
      "session ended_at is floored, so runtime_ms cannot go negative"
    );
    assert.notEqual(session?.ended_at, PRE_START_ACTIVITY);

    const agent = await getAgent(store, "unhealed-main");
    assert.equal(
      agent?.ended_at,
      STARTED,
      "agent ended_at is floored even though it HAS an earlier event"
    );
    assert.notEqual(agent?.ended_at, PRE_START_ACTIVITY);
  } finally {
    await close();
  }
});

test("ISS-5429: the live SessionStart sweep holds back a non-canonical row and reports it", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const OFFSET_FORM_STARTED = "2026-06-22T07:00:00-05:00";
    const CANONICAL_ACTIVITY = "2026-06-22T10:00:00.000Z";
    await seedSession(
      store,
      "offset-form",
      SESSION_STATUS.ACTIVE,
      STALE_UPDATED_AT,
      CANONICAL_ACTIVITY,
      OFFSET_FORM_STARTED
    );
    await seedSession(
      store,
      "canonical",
      SESSION_STATUS.ACTIVE,
      STALE_UPDATED_AT,
      CANONICAL_ACTIVITY,
      "2026-06-22T07:00:00.000Z"
    );

    const logged: string[] = [];
    const lifecycle = createSqliteLifecycle(
      prisma,
      createSqliteTokenUsageStore(prisma),
      {
        detectBillingMode: () => "unknown",
        log: (message: string) => logged.push(message),
        now: () => NOW,
      }
    );
    const processed = await lifecycle.processEvent(
      "SessionStart",
      { session_id: "in-flight", cwd: "/tmp/iss5182" },
      "claude"
    );
    assert.equal(processed, true, "the hook transaction committed");

    const offsetForm = await getSession(store, "offset-form");
    assert.equal(
      offsetForm?.status,
      SESSION_STATUS.ACTIVE,
      "the live lane leaves the row for the next boot's heal rather than zeroing its duration"
    );
    assert.equal(
      offsetForm?.ended_at,
      null,
      "no ended_at is written, so none can precede started_at"
    );

    const canonical = await getSession(store, "canonical");
    assert.equal(canonical?.status, SESSION_STATUS.INACTIVE);
    assert.equal(canonical?.ended_at, CANONICAL_ACTIVITY);

    assert.ok(
      logged.some((message) => message.includes("held back 1 stale session")),
      `the live lane reports the held-back row, got ${JSON.stringify(logged)}`
    );
  } finally {
    await close();
  }
});

test("ISS-5330: the sweep holds back a row mixing second and millisecond precision, and counts it", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const WHOLE_SECOND_STARTED = "2026-06-22T10:00:00Z";
    const LATER_ACTIVITY = "2026-06-22T10:00:00.999Z";
    await seedSession(
      store,
      "mixed-precision",
      SESSION_STATUS.ACTIVE,
      STALE_UPDATED_AT,
      LATER_ACTIVITY,
      WHOLE_SECOND_STARTED
    );

    const result = await prisma.write((client) =>
      client.$transaction((tx) => sweepStaleActiveSessions(tx, { now: NOW }))
    );
    assert.equal(result.swept, 0, "a mixed-precision row is not swept");
    assert.equal(result.heldBack, 1, "but it IS counted, which it never was");

    const row = await getSession(store, "mixed-precision");
    assert.equal(row?.status, SESSION_STATUS.ACTIVE);
    assert.equal(
      row?.ended_at,
      null,
      "no ended_at is written, so none can precede the row's true last activity"
    );
  } finally {
    await close();
  }
});

test("ISS-5429: a non-date-shaped started_at with canonical activity is still swept", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const ACTIVITY = "2026-06-22T07:30:00.000Z";
    await seedSession(
      store,
      "junk-start",
      SESSION_STATUS.ACTIVE,
      STALE_UPDATED_AT,
      ACTIVITY,
      ""
    );

    const result = await sweepOrphanedSessions(prisma, NOW);
    assert.equal(result.swept, 1);
    assert.equal(
      result.heldBack,
      0,
      "nothing is unsound here — the floor is the canonical epoch literal"
    );

    const row = await getSession(store, "junk-start");
    assert.equal(row?.status, SESSION_STATUS.INACTIVE);
    assert.equal(
      row?.ended_at,
      ACTIVITY,
      "ended_at is the real last activity, not the 1970 epoch"
    );
  } finally {
    await close();
  }
});

test("ISS-5182: a stale set larger than SWEEP_ID_CHUNK is swept across chunks, error arm included", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const TOTAL = SWEEP_ID_CHUNK + 3;
    const NON_ERROR = 2;
    const ACTIVITY = "2026-06-22T07:30:00.000Z";
    const STARTED = "2026-06-22T07:00:00.000Z";
    const sessions: SeedSessionRow[] = [];
    const agents: SeedAgentRow[] = [];
    for (let index = 0; index < TOTAL; index += 1) {
      const id = `s${String(index).padStart(4, "0")}`;
      sessions.push({
        id,
        status: SESSION_STATUS.ACTIVE,
        updatedAt: STALE_UPDATED_AT,
        lastActivityAt: ACTIVITY,
        startedAt: STARTED,
        endsWithError: index < NON_ERROR ? null : 1,
      });
      agents.push({
        id: `${id}-main`,
        sessionId: id,
        status: DESKTOP_AGENT_STATUS.RUNNING,
        startedAt: STARTED,
        type: "main",
      });
    }
    await seedSessions(store, sessions);
    await seedAgents(store, agents);

    const boundParamCounts: number[] = [];
    const result = await prisma.write((client) =>
      client.$transaction((tx) =>
        sweepStaleActiveSessions(recordBoundParams(tx, boundParamCounts), {
          now: NOW,
        })
      )
    );
    assert.equal(
      result.swept,
      TOTAL,
      "every stale session is swept, not just chunk 1"
    );

    assert.ok(
      boundParamCounts.length > 0,
      "the sweep issued at least one raw statement"
    );
    assert.ok(
      Math.max(...boundParamCounts) <= EVENT_INSERT_PARAM_CAP,
      `no statement may bind more than ${EVENT_INSERT_PARAM_CAP} parameters, saw ${Math.max(...boundParamCounts)}`
    );

    const sessionStatuses = await countByStatus(store, "sessions");
    assert.equal(
      sessionStatuses[SESSION_STATUS.ACTIVE],
      undefined,
      "no session is left active past the chunk boundary"
    );
    assert.equal(sessionStatuses[SESSION_STATUS.ERROR], TOTAL - NON_ERROR);
    assert.equal(sessionStatuses[SESSION_STATUS.INACTIVE], NON_ERROR);
    assert.equal(
      await countMissingEndedAt(store, "sessions"),
      0,
      "every swept session got an ended_at, in every chunk"
    );

    const agentStatuses = await countByStatus(store, "agents");
    assert.equal(
      agentStatuses[DESKTOP_AGENT_STATUS.ERROR],
      TOTAL - NON_ERROR,
      "every error-ending session's main agent is error, past the boundary too"
    );
    assert.equal(agentStatuses[DESKTOP_AGENT_STATUS.COMPLETED], NON_ERROR);
    assert.equal(await countMissingEndedAt(store, "agents"), 0);
  } finally {
    await close();
  }
});
