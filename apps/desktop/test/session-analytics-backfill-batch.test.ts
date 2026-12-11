import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import {
  backfillSessionAnalytics,
  recomputeHeadlessSessionAnalytics,
  recomputeHeadlessTurnBuckets,
  recomputeImportedAgentTurnAnalytics,
} from "../src/main/database/session-analytics-maintenance.js";
import { upsertSessionAnalyticsRollup } from "../src/main/database/session-analytics-rollup.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { ROLLUP_OPTS } from "./rollup-options-test-utils.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const NOW = "2026-06-21T12:00:00.000Z";

async function openTempDb(): Promise<{ db: SqliteDb; dir: string }> {
  const dir = await mkdtemp(
    path.join(os.tmpdir(), "session-analytics-backfill-")
  );
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => NOW,
  });
  return { db, dir };
}

type SeedSession = {
  id: string;
  status: string;
  harness: string;
  startedAt: string | null;
  endedAt: string | null;
  metadata: string | null;
  events: { type: string; tool?: string | null }[];
  tokens?: {
    model: string;
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    cost: number;
  }[];
};

const SESSIONS: SeedSession[] = [
  {
    id: "sess-human",
    status: "completed",
    harness: "claude_code",
    startedAt: "2026-06-20T08:00:00.000Z",
    endedAt: "2026-06-20T08:05:00.000Z",
    metadata: '{"author":"human"}',
    events: [
      { type: "user" },
      { type: "prompt" },
      { type: "assistant" },
      { type: "assistant_tool_use", tool: "Bash" },
      { type: "tool_result", tool: "Bash" },
      { type: "tool_error", tool: "Read" },
      { type: "session_failed" },
    ],
    tokens: [
      {
        model: "claude-opus",
        input: 100,
        output: 50,
        cacheRead: 10,
        cacheWrite: 5,
        cost: 1.25,
      },
      {
        model: "claude-haiku",
        input: 200,
        output: 80,
        cacheRead: 0,
        cacheWrite: 0,
        cost: 0.5,
      },
    ],
  },
  {
    id: "sess-agent",
    status: "running",
    harness: "codex",
    startedAt: "2026-06-19T10:00:00.000Z",
    endedAt: null,
    metadata: '{"role":"human"}',
    events: [
      { type: "user" },
      { type: "assistant" },
      { type: "assistant", tool: "Grep" },
    ],
  },
  {
    id: "sess-empty",
    status: "abandoned",
    harness: "opencode",
    startedAt: "2026-06-18T00:00:00.000Z",
    endedAt: "2026-06-18T00:00:00.000Z",
    metadata: null,
    events: [],
  },
  {
    id: "sess-meta-human",
    status: "completed",
    harness: "claude_code",
    startedAt: "2026-06-17T09:00:00.000Z",
    endedAt: "2026-06-17T09:30:00.000Z",
    metadata: '{"a":"human","b":"human","c":"human"}',
    events: [
      { type: "assistant" },
      { type: "assistant_tool_use", tool: "Edit" },
    ],
  },
];

async function seedSessions(db: SqliteDb): Promise<void> {
  let eventCounter = 0;
  for (const session of SESSIONS) {
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      session.id,
      session.status,
      session.harness,
      session.startedAt,
      session.endedAt,
      NOW,
      session.metadata
    );
    for (const event of session.events) {
      eventCounter += 1;
      await db.run(
        `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
         VALUES ($1, $2, $3, $4, $5)`,
        `evt-${eventCounter}`,
        session.id,
        event.type,
        event.tool ?? null,
        session.startedAt ?? NOW
      );
    }
    for (const token of session.tokens ?? []) {
      await db.run(
        `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_estimated)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        session.id,
        token.model,
        token.input,
        token.output,
        token.cacheRead,
        token.cacheWrite,
        token.cost
      );
    }
  }
}

async function readRollups(db: SqliteDb): Promise<{
  rollups: Record<string, Record<string, unknown>>;
  updatedAtTypes: Record<string, string>;
}> {
  const analytics = await db.prisma.client.$queryRawUnsafe<
    Record<string, unknown>[]
  >("SELECT * FROM session_analytics ORDER BY session_id");
  const rollups: Record<string, Record<string, unknown>> = {};
  const updatedAtTypes: Record<string, string> = {};
  for (const row of analytics) {
    const { updated_at, ...rest } = row;
    updatedAtTypes[`analytics:${String(row.session_id)}`] = typeof updated_at;
    rollups[`analytics:${String(row.session_id)}`] = rest;
  }
  return { rollups, updatedAtTypes };
}

test("batched backfill produces identical rollups to the per-session path", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.run("DELETE FROM session_analytics");

    await seedSessions(db);

    await db.prisma.write((client) =>
      client.$transaction(async (tx) => {
        for (const session of SESSIONS) {
          await upsertSessionAnalyticsRollup(tx, session.id, NOW, ROLLUP_OPTS);
        }
      })
    );
    const golden = await readRollups(db);

    assert.equal(
      Object.keys(golden.rollups).filter((k) => k.startsWith("analytics:"))
        .length,
      SESSIONS.length
    );
    assert.equal(golden.rollups["analytics:sess-human"]?.is_human, 1);
    assert.equal(golden.rollups["analytics:sess-human"]?.human_turns, 2);
    assert.equal(golden.rollups["analytics:sess-human"]?.event_count, 7);
    assert.equal(golden.rollups["analytics:sess-human"]?.tool_invocations, 3);
    assert.equal(golden.rollups["analytics:sess-human"]?.error_events, 2);
    assert.equal(golden.rollups["analytics:sess-human"]?.input_tokens, 300);
    assert.equal(golden.rollups["analytics:sess-human"]?.output_tokens, 130);
    assert.equal(golden.rollups["analytics:sess-human"]?.est_cost, 1.75);
    assert.equal(golden.rollups["analytics:sess-human"]?.runtime_ms, 300_000);
    assert.equal(golden.rollups["analytics:sess-agent"]?.is_human, 0);
    assert.equal(golden.rollups["analytics:sess-agent"]?.runtime_ms, null);
    assert.equal(golden.rollups["analytics:sess-empty"]?.event_count, 0);
    assert.equal(golden.rollups["analytics:sess-meta-human"]?.is_human, 0);
    assert.equal(golden.rollups["analytics:sess-meta-human"]?.human_turns, 0);
    assert.equal(golden.updatedAtTypes["analytics:sess-human"], "string");

    await db.run("DELETE FROM session_analytics");

    const logs: string[] = [];
    await backfillSessionAnalytics(db.prisma, (m) => logs.push(m));

    const batched = await readRollups(db);
    assert.deepEqual(batched.rollups, golden.rollups);
    assert.deepEqual(batched.updatedAtTypes, golden.updatedAtTypes);
    assert.ok(
      logs.some((m) =>
        m.includes(
          `session-analytics backfill complete: ${SESSIONS.length}/${SESSIONS.length}`
        )
      ),
      `expected completion log, got: ${logs.join(" | ")}`
    );

    const backfilledWatermarks = await db.prisma.client.$queryRawUnsafe<
      { id: string; updated_at: string }[]
    >("SELECT id, updated_at FROM sessions");
    assert.equal(backfilledWatermarks.length, SESSIONS.length);
    for (const row of backfilledWatermarks) {
      assert.equal(
        row.updated_at,
        NOW,
        `expected ${row.id} watermark to be untouched, got ${row.updated_at}`
      );
    }

    await backfillSessionAnalytics(db.prisma, () => undefined);
    assert.deepEqual((await readRollups(db)).rollups, golden.rollups);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2641: valid $.messages with 3 role:human entries → transcript path, human_turns=3, is_human=1", async () => {
  const { db, dir } = await openTempDb();
  try {
    const sid = "fea2641-transcript-3human";
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, 'completed', 'claude_code', '2026-06-20T08:00:00.000Z', '2026-06-20T08:05:00.000Z', $2, $3)`,
      sid,
      NOW,
      JSON.stringify({
        messages: [
          { role: "human", timestamp: "2026-06-20T08:00:01.000Z", text: "a" },
          {
            role: "assistant",
            timestamp: "2026-06-20T08:00:02.000Z",
            text: "b",
          },
          { role: "human", timestamp: "2026-06-20T08:00:03.000Z", text: "c" },
          { role: "human", timestamp: "2026-06-20T08:00:04.000Z", text: "d" },
        ],
      })
    );
    await db.run(
      `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
       VALUES ('fea2641-t1-evt1', $1, 'assistant', NULL, '2026-06-20T08:00:02.000Z')`,
      sid
    );

    await db.prisma.write((client) =>
      client.$transaction(async (tx) => {
        await upsertSessionAnalyticsRollup(tx, sid, NOW, ROLLUP_OPTS);
      })
    );

    const [row] = await db.prisma.client.$queryRawUnsafe<
      { human_turns: number; is_human: number }[]
    >(
      "SELECT human_turns, is_human FROM session_analytics WHERE session_id = $1",
      sid
    );
    assert.equal(row.human_turns, 3, "transcript path: 3 role:human messages");
    assert.equal(row.is_human, 1, "3 >= 2 threshold → is_human");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2641: $.messages with 0 human entries overrides 5 hook events → transcript-wins-at-zero, human_turns=0, is_human=0", async () => {
  const { db, dir } = await openTempDb();
  try {
    const sid = "fea2641-transcript-zero-wins";
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, 'completed', 'claude_code', '2026-06-20T09:00:00.000Z', '2026-06-20T09:05:00.000Z', $2, $3)`,
      sid,
      NOW,
      JSON.stringify({
        messages: [
          {
            role: "assistant",
            timestamp: "2026-06-20T09:00:01.000Z",
            text: "the human asked something",
          },
          {
            role: "assistant",
            timestamp: "2026-06-20T09:00:02.000Z",
            text: "another human-related response",
          },
        ],
      })
    );
    for (let i = 1; i <= 5; i++) {
      await db.run(
        `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
         VALUES ($1, $2, $3, NULL, '2026-06-20T09:00:00.000Z')`,
        `fea2641-t2-evt${i}`,
        sid,
        i <= 3 ? "user" : "prompt"
      );
    }

    await db.prisma.write((client) =>
      client.$transaction(async (tx) => {
        await upsertSessionAnalyticsRollup(tx, sid, NOW, ROLLUP_OPTS);
      })
    );

    const [row] = await db.prisma.client.$queryRawUnsafe<
      { human_turns: number; is_human: number }[]
    >(
      "SELECT human_turns, is_human FROM session_analytics WHERE session_id = $1",
      sid
    );
    assert.equal(
      row.human_turns,
      0,
      "transcript returns 0 → overrides hook count 5"
    );
    assert.equal(row.is_human, 0, "0 < 2 threshold → not human");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2641: NULL metadata with 2 user/prompt events → hook fallback, human_turns=2, is_human=1", async () => {
  const { db, dir } = await openTempDb();
  try {
    const sid = "fea2641-null-meta-hook";
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, 'completed', 'claude_code', '2026-06-20T10:00:00.000Z', '2026-06-20T10:05:00.000Z', $2, NULL)`,
      sid,
      NOW
    );
    await db.run(
      `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
       VALUES ('fea2641-t3-evt1', $1, 'user', NULL, '2026-06-20T10:00:01.000Z'),
              ('fea2641-t3-evt2', $1, 'prompt', NULL, '2026-06-20T10:00:02.000Z')`,
      sid
    );

    await db.prisma.write((client) =>
      client.$transaction(async (tx) => {
        await upsertSessionAnalyticsRollup(tx, sid, NOW, ROLLUP_OPTS);
      })
    );

    const [row] = await db.prisma.client.$queryRawUnsafe<
      { human_turns: number; is_human: number }[]
    >(
      "SELECT human_turns, is_human FROM session_analytics WHERE session_id = $1",
      sid
    );
    assert.equal(row.human_turns, 2, "NULL metadata → hook fallback = 2");
    assert.equal(row.is_human, 1, "2 >= 2 threshold → is_human");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2641: valid JSON without $.messages key and 3 user/prompt events → hook fallback, human_turns=3, is_human=1", async () => {
  const { db, dir } = await openTempDb();
  try {
    const sid = "fea2641-no-messages-key-hook";
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, 'completed', 'codex', '2026-06-20T11:00:00.000Z', '2026-06-20T11:05:00.000Z', $2, $3)`,
      sid,
      NOW,
      '{"harness":"codex"}'
    );
    for (let i = 1; i <= 3; i++) {
      await db.run(
        `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
         VALUES ($1, $2, $3, NULL, '2026-06-20T11:00:00.000Z')`,
        `fea2641-t4-evt${i}`,
        sid,
        i <= 2 ? "user" : "prompt"
      );
    }

    await db.prisma.write((client) =>
      client.$transaction(async (tx) => {
        await upsertSessionAnalyticsRollup(tx, sid, NOW, ROLLUP_OPTS);
      })
    );

    const [row] = await db.prisma.client.$queryRawUnsafe<
      { human_turns: number; is_human: number }[]
    >(
      "SELECT human_turns, is_human FROM session_analytics WHERE session_id = $1",
      sid
    );
    assert.equal(
      row.human_turns,
      3,
      "no $.messages key → transcript NULL → hook fallback = 3"
    );
    assert.equal(row.is_human, 1, "3 >= 2 threshold → is_human");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2641: $.messages with primitive elements and non-human objects → only 2 human objects counted, human_turns=2, is_human=1", async () => {
  const { db, dir } = await openTempDb();
  try {
    const sid = "fea2641-mixed-messages";
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, 'completed', 'claude_code', '2026-06-20T12:00:00.000Z', '2026-06-20T12:05:00.000Z', $2, $3)`,
      sid,
      NOW,
      JSON.stringify({
        messages: [
          null,
          "just a bare string",
          42,
          { role: "assistant" },
          { role: "tool" },
          { role: "human" },
          { role: "human" },
        ],
      })
    );

    await db.prisma.write((client) =>
      client.$transaction(async (tx) => {
        await upsertSessionAnalyticsRollup(tx, sid, NOW, ROLLUP_OPTS);
      })
    );

    const [row] = await db.prisma.client.$queryRawUnsafe<
      { human_turns: number; is_human: number }[]
    >(
      "SELECT human_turns, is_human FROM session_analytics WHERE session_id = $1",
      sid
    );
    assert.equal(
      row.human_turns,
      2,
      "primitive elements skipped by the m.type guard, non-human roles not counted; only 2 human objects counted"
    );
    assert.equal(row.is_human, 1, "2 >= 2 threshold → is_human");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("backfill spans multiple chunks: every session rolled up across chunk boundaries", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.run("DELETE FROM session_analytics");
    await seedSessions(db);
    await db.run("DELETE FROM session_analytics");

    const logs: string[] = [];
    await backfillSessionAnalytics(db.prisma, (m) => logs.push(m), 2);

    const { rollups } = await readRollups(db);
    const analyticsKeys = Object.keys(rollups).filter((k) =>
      k.startsWith("analytics:")
    );
    assert.equal(analyticsKeys.length, SESSIONS.length);
    for (const session of SESSIONS) {
      assert.ok(
        rollups[`analytics:${session.id}`],
        `missing rollup for ${session.id}`
      );
    }
    assert.ok(
      logs.some((m) =>
        m.includes(
          `session-analytics backfill complete: ${SESSIONS.length}/${SESSIONS.length}`
        )
      ),
      `expected completion log, got: ${logs.join(" | ")}`
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3143 (D6): recomputeAnalyticsRollups byte-budgeted chunking matches per-session counts, incl. an over-budget session", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.run("DELETE FROM session_analytics");
    await seedSessions(db);

    const bigId = "sess-over-budget";
    const padding = "x".repeat(9 * 1024 * 1024);
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, 'completed', 'claude_code', '2026-06-16T08:00:00.000Z', '2026-06-16T08:10:00.000Z', $2, $3)`,
      bigId,
      NOW,
      JSON.stringify({
        pad: padding,
        messages: [
          { role: "human", timestamp: "2026-06-16T08:00:01.000Z", text: "a" },
          {
            role: "assistant",
            timestamp: "2026-06-16T08:00:02.000Z",
            text: "b",
          },
          { role: "human", timestamp: "2026-06-16T08:00:03.000Z", text: "c" },
        ],
      })
    );

    const allIds = [...SESSIONS.map((s) => s.id), bigId];

    await db.prisma.write((client) =>
      client.$transaction(async (tx) => {
        for (const id of allIds) {
          await upsertSessionAnalyticsRollup(tx, id, NOW, ROLLUP_OPTS);
        }
      })
    );
    const golden = await readRollups(db);
    assert.equal(golden.rollups[`analytics:${bigId}`]?.human_turns, 2);
    assert.equal(golden.rollups[`analytics:${bigId}`]?.is_human, 1);

    await db.run("DELETE FROM session_analytics");
    await db.recomputeAnalyticsRollups(allIds);

    const batched = await readRollups(db);
    assert.deepEqual(batched.rollups, golden.rollups);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2870: a headless session is marked is_human=0 even with human turns and markers", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.run("DELETE FROM session_analytics");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ('sess-headless', 'completed', 'claude_code', $1, $2, $1, $3)`,
      "2026-06-20T08:00:00.000Z",
      "2026-06-20T08:05:00.000Z",
      '{"entrypoint":"sdk-ts","a":"human","b":"human","c":"human"}'
    );
    for (const [i, type] of ["user", "prompt", "assistant"].entries()) {
      await db.run(
        `INSERT INTO events (id, session_id, event_type, created_at)
         VALUES ($1, 'sess-headless', $2, $3)`,
        `h-evt-${i}`,
        type,
        "2026-06-20T08:00:00.000Z"
      );
    }

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertSessionAnalyticsRollup(tx, "sess-headless", NOW, ROLLUP_OPTS)
      )
    );

    const rows = await db.prisma.client.$queryRawUnsafe<
      { human_turns: number; is_human: number }[]
    >(
      "SELECT human_turns, is_human FROM session_analytics WHERE session_id = 'sess-headless'"
    );
    assert.equal(Number(rows[0]?.human_turns), 2);
    assert.equal(Number(rows[0]?.is_human), 0);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2870: recomputeHeadlessSessionAnalytics flips mis-marked headless rows and is idempotent", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.run("DELETE FROM session_analytics");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-headless-old', 'completed', 'claude_code', $1, $1, $2)`,
      "2026-06-20T08:00:00.000Z",
      '{"permissionMode":"bypassPermissions"}'
    );
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-real-human', 'completed', 'claude_code', $1, $1, $2)`,
      "2026-06-20T09:00:00.000Z",
      '{"author":"human"}'
    );
    for (const [i, id] of ["sess-headless-old", "sess-real-human"].entries()) {
      for (const type of ["user", "prompt"]) {
        await db.run(
          `INSERT INTO events (id, session_id, event_type, created_at)
           VALUES ($1, $2, $3, $4)`,
          `r-evt-${i}-${type}`,
          id,
          type,
          "2026-06-20T08:00:00.000Z"
        );
      }
    }
    for (const id of ["sess-headless-old", "sess-real-human"]) {
      await db.run(
        `INSERT INTO session_analytics (session_id, started_at, human_turns, is_human)
         VALUES ($1, '2026-06-20T08:00:00.000Z', 2, 1)`,
        id
      );
    }

    const logs: string[] = [];
    await recomputeHeadlessSessionAnalytics(db.prisma, (m) => logs.push(m));

    const byId = new Map(
      (
        await db.prisma.client.$queryRawUnsafe<
          { session_id: string; is_human: number }[]
        >("SELECT session_id, is_human FROM session_analytics")
      ).map((r) => [r.session_id, Number(r.is_human)])
    );
    assert.equal(byId.get("sess-headless-old"), 0);
    assert.equal(byId.get("sess-real-human"), 1);
    assert.ok(
      logs.some((m) =>
        m.includes("headless session-analytics recompute complete")
      )
    );

    const readWatermarks = async () =>
      new Map(
        (
          await db.prisma.client.$queryRawUnsafe<
            { id: string; updated_at: string }[]
          >("SELECT id, updated_at FROM sessions")
        ).map((r) => [r.id, r.updated_at])
      );
    const watermarks = await readWatermarks();
    assert.ok(
      (watermarks.get("sess-headless-old") ?? "") > "2026-06-20T08:00:00.000Z",
      `expected healed session watermark to advance, got ${watermarks.get("sess-headless-old")}`
    );
    assert.equal(watermarks.get("sess-real-human"), "2026-06-20T09:00:00.000Z");

    const logs2: string[] = [];
    await recomputeHeadlessSessionAnalytics(db.prisma, (m) => logs2.push(m));
    assert.equal(logs2.length, 0);
    const watermarksAfter = await readWatermarks();
    assert.equal(
      watermarksAfter.get("sess-headless-old"),
      watermarks.get("sess-headless-old")
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3266: recomputeHeadlessTurnBuckets re-derives stale 'human' buckets for a below-threshold headless session the is_human heal skips", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    const TS = "2026-06-20T08:00:00.000Z";
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-exec', 'completed', 'claude_code', $1, $1, $2)`,
      TS,
      `{"entrypoint":"claude-codex-exec","messages":[{"role":"human","timestamp":"${TS}"}],"tokenSeries":[{"timestamp":"${TS}","model":"m","input":1,"output":1}]}`
    );
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-human', 'completed', 'claude_code', $1, $1, $2)`,
      TS,
      `{"messages":[{"role":"human","timestamp":"${TS}"}]}`
    );
    for (const id of ["sess-exec", "sess-human"]) {
      await db.run(
        `INSERT INTO session_turn_bucket (session_id, ts, turn_kind, turn_count)
         VALUES ($1, $2, 'human', 1)`,
        id,
        TS
      );
    }

    const logs: string[] = [];
    await recomputeHeadlessTurnBuckets(db.prisma, (m) => logs.push(m));

    const buckets = async (id: string) =>
      await db.prisma.client.$queryRawUnsafe<
        { turn_kind: string; turn_count: number }[]
      >(
        "SELECT turn_kind, turn_count FROM session_turn_bucket WHERE session_id = $1",
        id
      );
    assert.deepEqual(await buckets("sess-exec"), [
      { turn_kind: "agent", turn_count: 1 },
    ]);
    assert.deepEqual(await buckets("sess-human"), [
      { turn_kind: "human", turn_count: 1 },
    ]);
    assert.ok(
      logs.some((m) => m.includes("headless turn-bucket recompute complete"))
    );

    const logs2: string[] = [];
    await recomputeHeadlessTurnBuckets(db.prisma, (m) => logs2.push(m));
    assert.equal(logs2.length, 0);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3485: a multi-chunk headless heal staggers updated_at per chunk (bounded sync-cursor top group)", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.run("DELETE FROM session_analytics");

    const staleIds = Array.from({ length: 6 }, (_, i) => `sess-headless-${i}`);
    for (const id of staleIds) {
      await db.run(
        `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
         VALUES ($1, 'completed', 'claude_code', $2, $2, $3)`,
        id,
        "2026-06-20T08:00:00.000Z",
        '{"permissionMode":"bypassPermissions"}'
      );
      for (const type of ["user", "prompt"]) {
        await db.run(
          `INSERT INTO events (id, session_id, event_type, created_at)
           VALUES ($1, $2, $3, $4)`,
          `mc-evt-${id}-${type}`,
          id,
          type,
          "2026-06-20T08:00:00.000Z"
        );
      }
      await db.run(
        `INSERT INTO session_analytics (session_id, started_at, human_turns, is_human)
         VALUES ($1, '2026-06-20T08:00:00.000Z', 2, 1)`,
        id
      );
    }

    await recomputeHeadlessSessionAnalytics(db.prisma, () => undefined, 1);

    const watermarks = (
      await db.prisma.client.$queryRawUnsafe<
        { id: string; updated_at: string }[]
      >("SELECT id, updated_at FROM sessions WHERE id LIKE 'sess-headless-%'")
    ).map((r) => r.updated_at);

    for (const w of watermarks) {
      assert.ok(
        w > "2026-06-20T08:00:00.000Z",
        `expected healed watermark to advance, got ${w}`
      );
    }
    const distinct = new Set(watermarks);
    assert.equal(
      distinct.size,
      staleIds.length,
      `expected ${staleIds.length} distinct per-chunk watermarks, got ${distinct.size}: ${[...distinct].join(", ")}`
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3226: $.assistantMessages=7 with only importer event types → transcript path, agent_turns=7", async () => {
  const { db, dir } = await openTempDb();
  try {
    const sid = "fea3226-transcript-7";
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, 'completed', 'claude_code', '2026-06-20T08:00:00.000Z', '2026-06-20T08:05:00.000Z', $2, $3)`,
      sid,
      NOW,
      '{"assistantMessages":7,"userMessages":3}'
    );
    for (const [i, type] of [
      "Stop",
      "PreToolUse",
      "PostToolUse",
      "TurnDuration",
    ].entries()) {
      await db.run(
        `INSERT INTO events (id, session_id, event_type, created_at)
         VALUES ($1, $2, $3, '2026-06-20T08:00:01.000Z')`,
        `fea3226-t1-evt${i}`,
        sid,
        type
      );
    }

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertSessionAnalyticsRollup(tx, sid, NOW, ROLLUP_OPTS)
      )
    );

    const [row] = await db.prisma.client.$queryRawUnsafe<
      { agent_turns: number }[]
    >("SELECT agent_turns FROM session_analytics WHERE session_id = $1", sid);
    assert.equal(
      Number(row.agent_turns),
      7,
      "transcript path: $.assistantMessages wins over the 0-scoring heuristic"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3226: $.assistantMessages=0 overrides 3 assistant-named events → transcript-wins-at-zero, agent_turns=0", async () => {
  const { db, dir } = await openTempDb();
  try {
    const sid = "fea3226-zero-wins";
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, 'completed', 'codex', '2026-06-20T09:00:00.000Z', '2026-06-20T09:05:00.000Z', $2, $3)`,
      sid,
      NOW,
      '{"assistantMessages":0}'
    );
    for (let i = 1; i <= 3; i++) {
      await db.run(
        `INSERT INTO events (id, session_id, event_type, created_at)
         VALUES ($1, $2, 'assistant', '2026-06-20T09:00:01.000Z')`,
        `fea3226-t2-evt${i}`,
        sid
      );
    }

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertSessionAnalyticsRollup(tx, sid, NOW, ROLLUP_OPTS)
      )
    );

    const [row] = await db.prisma.client.$queryRawUnsafe<
      { agent_turns: number }[]
    >("SELECT agent_turns FROM session_analytics WHERE session_id = $1", sid);
    assert.equal(
      Number(row.agent_turns),
      0,
      "transcript returns 0 → overrides heuristic count 3"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3226: no $.assistantMessages key → heuristic fallback counts events, NEVER the visible $.messages rows", async () => {
  const { db, dir } = await openTempDb();
  try {
    const sid = "fea3226-hook-fallback";
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, 'completed', 'claude_code', '2026-06-20T10:00:00.000Z', '2026-06-20T10:05:00.000Z', $2, $3)`,
      sid,
      NOW,
      JSON.stringify({
        messages: [
          { role: "assistant", text: "a" },
          { role: "assistant", text: "b" },
          { role: "assistant", text: "c" },
          { role: "assistant", text: "d" },
        ],
      })
    );
    for (let i = 1; i <= 2; i++) {
      await db.run(
        `INSERT INTO events (id, session_id, event_type, created_at)
         VALUES ($1, $2, 'assistant', '2026-06-20T10:00:01.000Z')`,
        `fea3226-t3-evt${i}`,
        sid
      );
    }

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertSessionAnalyticsRollup(tx, sid, NOW, ROLLUP_OPTS)
      )
    );

    const [row] = await db.prisma.client.$queryRawUnsafe<
      { agent_turns: number }[]
    >("SELECT agent_turns FROM session_analytics WHERE session_id = $1", sid);
    assert.equal(
      Number(row.agent_turns),
      2,
      "no $.assistantMessages → event heuristic (2), never the 4 visible assistant rows"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3226: recomputeImportedAgentTurnAnalytics heals frozen zeros, skips agreeing and hook-only rows, converges", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.run("DELETE FROM session_analytics");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-agt-stale', 'completed', 'claude_code', $1, $1, $2)`,
      "2026-06-20T08:00:00.000Z",
      '{"assistantMessages":5}'
    );
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-agt-ok', 'completed', 'claude_code', $1, $1, $2)`,
      "2026-06-20T09:00:00.000Z",
      '{"assistantMessages":3}'
    );
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-agt-hookonly', 'completed', 'claude_code', $1, $1, NULL)`,
      "2026-06-20T10:00:00.000Z"
    );
    const SENTINEL = "2026-06-20T11:00:00.000Z";
    for (const [id, agentTurns] of [
      ["sess-agt-stale", 0],
      ["sess-agt-ok", 3],
      ["sess-agt-hookonly", 2],
    ] as const) {
      await db.run(
        `INSERT INTO session_analytics (session_id, started_at, agent_turns, updated_at)
         VALUES ($1, '2026-06-20T08:00:00.000Z', $2, $3)`,
        id,
        agentTurns,
        SENTINEL
      );
    }

    const logs: string[] = [];
    await recomputeImportedAgentTurnAnalytics(db.prisma, (m) => logs.push(m));

    const rows = await db.prisma.client.$queryRawUnsafe<
      { session_id: string; agent_turns: number; updated_at: string }[]
    >("SELECT session_id, agent_turns, updated_at FROM session_analytics");
    const byId = new Map(rows.map((r) => [r.session_id, r]));
    assert.equal(Number(byId.get("sess-agt-stale")?.agent_turns), 5);
    assert.notEqual(byId.get("sess-agt-stale")?.updated_at, SENTINEL);
    assert.equal(Number(byId.get("sess-agt-ok")?.agent_turns), 3);
    assert.equal(byId.get("sess-agt-ok")?.updated_at, SENTINEL);
    assert.equal(Number(byId.get("sess-agt-hookonly")?.agent_turns), 2);
    assert.equal(byId.get("sess-agt-hookonly")?.updated_at, SENTINEL);
    assert.ok(
      logs.some((m) =>
        m.includes("imported agent-turn recompute complete (FEA-3226): 1/1")
      ),
      `expected completion log, got: ${logs.join(" | ")}`
    );

    const sessionRows = await db.prisma.client.$queryRawUnsafe<
      { id: string; updated_at: string }[]
    >("SELECT id, updated_at FROM sessions");
    const sessById = new Map(sessionRows.map((r) => [r.id, r.updated_at]));
    assert.ok(
      (sessById.get("sess-agt-stale") ?? "") > "2026-06-20T08:00:00.000Z",
      `expected healed session watermark to advance, got ${sessById.get("sess-agt-stale")}`
    );
    assert.equal(sessById.get("sess-agt-ok"), "2026-06-20T09:00:00.000Z");
    assert.equal(sessById.get("sess-agt-hookonly"), "2026-06-20T10:00:00.000Z");

    const logs2: string[] = [];
    await recomputeImportedAgentTurnAnalytics(db.prisma, (m) => logs2.push(m));
    assert.equal(logs2.length, 0);
    const staleAfterFirstPass = sessById.get("sess-agt-stale");
    const rebumped = await db.prisma.client.$queryRawUnsafe<
      { updated_at: string }[]
    >("SELECT updated_at FROM sessions WHERE id = 'sess-agt-stale'");
    assert.equal(rebumped[0]?.updated_at, staleAfterFirstPass);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
