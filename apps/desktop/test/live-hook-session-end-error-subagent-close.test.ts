import assert from "node:assert/strict";
import { test } from "vitest";
import { createSqliteLifecycle } from "../src/main/database/live-hook.js";
import { createSqliteTokenUsageStore } from "../src/main/database/read-stores.js";
import type { OpenTestPrisma } from "./prisma-test-utils.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import { getAgent, getSession, NOW } from "./session-sweep-fixtures.js";

const SESSION_ID = "iss7658-session";
const MAIN_AGENT_ID = `${SESSION_ID}-main`;
const TRANSCRIPT_PATH = "/fake/iss7658.jsonl";
const SUBAGENT_STOP_AT = "2026-06-22T11:00:00.000Z";
const LATE_SUBAGENT_STOP_AT = "2026-06-22T13:00:00.000Z";
const FIRST_SUBAGENT = "first subagent";
const SECOND_SUBAGENT = "second subagent";

type AgentRow = { id: string; name: string; status: string; ended_at: string };

type Lifecycle = ReturnType<typeof createSqliteLifecycle>;

function errorEndingLifecycle(prisma: OpenTestPrisma["prisma"]): {
  lifecycle: Lifecycle;
  setNow: (value: string) => void;
} {
  let clock = NOW;
  const lifecycle = createSqliteLifecycle(
    prisma,
    createSqliteTokenUsageStore(prisma),
    {
      detectBillingMode: () => "unknown",
      extractTranscript: () => ({
        tokensByModel: new Map(),
        latestModel: null,
        compactionCount: 0,
        records: [],
        hasTrailingApiError: true,
      }),
      log: () => undefined,
      now: () => clock,
    }
  );
  return {
    lifecycle,
    setNow: (value: string) => {
      clock = value;
    },
  };
}

async function selectSubagents(
  store: OpenTestPrisma["db"]
): Promise<AgentRow[]> {
  const result = await store.query<AgentRow>(
    "SELECT id, name, status, ended_at FROM agents WHERE session_id = $1 AND type = 'subagent' ORDER BY name",
    [SESSION_ID]
  );
  return result.rows;
}

async function subagentStopAgentIds(
  store: OpenTestPrisma["db"]
): Promise<(string | null)[]> {
  const result = await store.query<{ agent_id: string | null }>(
    "SELECT agent_id FROM events WHERE session_id = $1 AND event_type = 'SubagentStop' ORDER BY created_at",
    [SESSION_ID]
  );
  return result.rows.map((row) => row.agent_id);
}

async function openSession(lifecycle: Lifecycle): Promise<void> {
  await lifecycle.processEvent(
    "SessionStart",
    {
      session_id: SESSION_ID,
      cwd: "/tmp/iss7658",
      transcript_path: TRANSCRIPT_PATH,
    },
    "claude"
  );
  await lifecycle.processEvent(
    "UserPromptSubmit",
    { session_id: SESSION_ID, transcript_path: TRANSCRIPT_PATH },
    "claude"
  );
}

async function spawnSubagent(
  lifecycle: Lifecycle,
  description: string
): Promise<void> {
  await lifecycle.processEvent(
    "PreToolUse",
    {
      session_id: SESSION_ID,
      tool_name: "Task",
      tool_input: { description, subagent_type: "worker" },
      transcript_path: TRANSCRIPT_PATH,
    },
    "claude"
  );
}

async function endSession(lifecycle: Lifecycle): Promise<boolean> {
  return await lifecycle.processEvent(
    "SessionEnd",
    { session_id: SESSION_ID, transcript_path: TRANSCRIPT_PATH },
    "claude"
  );
}

test("ISS-7658: SessionEnd's error arm closes a running subagent `completed`, not `error`", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const { lifecycle } = errorEndingLifecycle(prisma);
    await openSession(lifecycle);
    await spawnSubagent(lifecycle, FIRST_SUBAGENT);

    const before = await selectSubagents(store);
    assert.equal(before.length, 1, "the fixture spawned exactly one subagent");
    assert.equal(
      before[0].status,
      "working",
      "the subagent is working when SessionEnd lands"
    );
    assert.notEqual(
      (await getSession(store, SESSION_ID))?.status,
      "error",
      "the session is non-terminal, so SessionEnd performs the error transition itself"
    );

    assert.equal(await endSession(lifecycle), true, "the SessionEnd committed");

    assert.equal(
      (await getSession(store, SESSION_ID))?.status,
      "error",
      "the trailing API error still ends the session in error"
    );
    assert.equal(
      (await getAgent(store, MAIN_AGENT_ID))?.status,
      "error",
      "the main agent still carries the run's failure"
    );

    const subagent = await getAgent(store, before[0].id);
    assert.ok(subagent, "the subagent row survives the SessionEnd");
    assert.notEqual(
      subagent.status,
      "working",
      "no agent of a terminal session may still be running"
    );
    assert.equal(subagent.status, "completed");
    assert.equal(
      subagent.ended_at,
      NOW,
      "the closed subagent gets an end, so its duration is derivable"
    );
  } finally {
    await close();
  }
});

test("ISS-7658: a late SubagentStop still resolves after SessionEnd's error arm closed its row", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const { lifecycle, setNow } = errorEndingLifecycle(prisma);
    await openSession(lifecycle);
    await spawnSubagent(lifecycle, FIRST_SUBAGENT);
    assert.equal(
      (await selectSubagents(store))[0]?.status,
      "working",
      "the subagent is working when SessionEnd lands"
    );

    await endSession(lifecycle);

    const [subagent] = await selectSubagents(store);
    assert.equal(
      subagent?.status,
      "completed",
      "SessionEnd closed the subagent into the set matchSubagent admits"
    );

    setNow(LATE_SUBAGENT_STOP_AT);
    assert.equal(
      await lifecycle.processEvent(
        "SubagentStop",
        {
          session_id: SESSION_ID,
          description: FIRST_SUBAGENT,
          transcript_path: TRANSCRIPT_PATH,
        },
        "claude"
      ),
      true,
      "the late SubagentStop committed"
    );

    assert.deepEqual(
      await subagentStopAgentIds(store),
      [subagent.id],
      "the late stop is attributed to the subagent it names, not recorded against a null agent"
    );
    assert.equal(
      (await getAgent(store, subagent.id))?.ended_at,
      LATE_SUBAGENT_STOP_AT,
      "the matched row took the stop's own end, so the match really landed"
    );
  } finally {
    await close();
  }
});

test("ISS-7658: a subagent that already stopped keeps its own end across an error SessionEnd", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const { lifecycle, setNow } = errorEndingLifecycle(prisma);
    await openSession(lifecycle);
    await spawnSubagent(lifecycle, FIRST_SUBAGENT);
    await spawnSubagent(lifecycle, SECOND_SUBAGENT);

    setNow(SUBAGENT_STOP_AT);
    await lifecycle.processEvent(
      "SubagentStop",
      {
        session_id: SESSION_ID,
        description: SECOND_SUBAGENT,
        transcript_path: TRANSCRIPT_PATH,
      },
      "claude"
    );
    setNow(NOW);

    const before = await selectSubagents(store);
    assert.equal(before.length, 2, "the fixture spawned two subagents");
    const [firstBefore, secondBefore] = before;
    assert.equal(firstBefore.name, FIRST_SUBAGENT);
    assert.equal(
      firstBefore.status,
      "working",
      "the first subagent is still running when SessionEnd lands"
    );
    assert.equal(secondBefore.name, SECOND_SUBAGENT);
    assert.equal(
      secondBefore.status,
      "completed",
      "the second subagent reported its own outcome before SessionEnd"
    );

    await endSession(lifecycle);

    const first = await getAgent(store, firstBefore.id);
    assert.equal(first?.status, "completed");
    assert.equal(first?.ended_at, NOW, "the stranded subagent is closed now");

    const second = await getAgent(store, secondBefore.id);
    assert.equal(second?.status, "completed");
    assert.equal(
      second?.ended_at,
      SUBAGENT_STOP_AT,
      "its own end survives the terminal broom"
    );
    assert.notEqual(second?.ended_at, NOW);
  } finally {
    await close();
  }
});

test("ISS-7658: an error SessionEnd splits `error` onto the main agent and `completed` onto its subagent", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const { lifecycle, setNow } = errorEndingLifecycle(prisma);
    await openSession(lifecycle);

    setNow(SUBAGENT_STOP_AT);
    await lifecycle.processEvent(
      "Stop",
      {
        session_id: SESSION_ID,
        stop_reason: "error",
        transcript_path: TRANSCRIPT_PATH,
      },
      "claude"
    );
    setNow(NOW);
    await spawnSubagent(lifecycle, SECOND_SUBAGENT);

    const mainBefore = await getAgent(store, MAIN_AGENT_ID);
    assert.equal(
      mainBefore?.status,
      "working",
      "the user turn revived the main agent, so SessionEnd must close it"
    );
    const [stranded] = await selectSubagents(store);
    assert.equal(
      stranded?.status,
      "working",
      "the subagent is working when SessionEnd lands"
    );

    await endSession(lifecycle);

    assert.equal((await getSession(store, SESSION_ID))?.status, "error");
    const main = await getAgent(store, MAIN_AGENT_ID);
    assert.equal(
      main?.status,
      "error",
      "the run's failure still lands on the main spine"
    );
    assert.equal(main?.ended_at, NOW);
    assert.equal(
      (await getAgent(store, stranded.id))?.status,
      "completed",
      "the same statement pair closes the subagent completed, not error"
    );
  } finally {
    await close();
  }
});

test("ISS-7658: Stop(error) and SessionEnd's error arm close a running subagent identically", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const { lifecycle } = errorEndingLifecycle(prisma);
    await openSession(lifecycle);
    await spawnSubagent(lifecycle, FIRST_SUBAGENT);
    assert.equal((await selectSubagents(store))[0]?.status, "working");
    await lifecycle.processEvent(
      "Stop",
      {
        session_id: SESSION_ID,
        stop_reason: "error",
        transcript_path: TRANSCRIPT_PATH,
      },
      "claude"
    );
    const viaStop = (await selectSubagents(store))[0]?.status;

    const other = "iss7658-session-b";
    await lifecycle.processEvent(
      "SessionStart",
      {
        session_id: other,
        cwd: "/tmp/iss7658",
        transcript_path: "/fake/b.jsonl",
      },
      "claude"
    );
    await lifecycle.processEvent(
      "UserPromptSubmit",
      { session_id: other, transcript_path: "/fake/b.jsonl" },
      "claude"
    );
    await lifecycle.processEvent(
      "PreToolUse",
      {
        session_id: other,
        tool_name: "Task",
        tool_input: { description: FIRST_SUBAGENT, subagent_type: "worker" },
        transcript_path: "/fake/b.jsonl",
      },
      "claude"
    );
    const otherBefore = await store.query<AgentRow>(
      "SELECT id, name, status, ended_at FROM agents WHERE session_id = $1 AND type = 'subagent'",
      [other]
    );
    assert.equal(otherBefore.rows[0]?.status, "working");
    await lifecycle.processEvent(
      "SessionEnd",
      { session_id: other, transcript_path: "/fake/b.jsonl" },
      "claude"
    );
    assert.equal(
      (await getSession(store, other))?.status,
      "error",
      "the second session took the error arm too, so the arms are comparable"
    );
    const viaSessionEnd = (await getAgent(store, otherBefore.rows[0].id))
      ?.status;

    assert.equal(viaStop, "completed");
    assert.equal(
      viaSessionEnd,
      viaStop,
      "the two terminal arms close a running subagent at the same status"
    );
  } finally {
    await close();
  }
});

test("ISS-7658: a replayed terminal SessionEnd does not re-stamp an already-closed main agent", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const { lifecycle, setNow } = errorEndingLifecycle(prisma);
    await openSession(lifecycle);

    setNow(SUBAGENT_STOP_AT);
    await lifecycle.processEvent(
      "Stop",
      {
        session_id: SESSION_ID,
        stop_reason: "error",
        transcript_path: TRANSCRIPT_PATH,
      },
      "claude"
    );
    setNow(NOW);
    const before = await getAgent(store, MAIN_AGENT_ID);
    assert.equal(before?.status, "error");
    assert.equal(
      before?.ended_at,
      SUBAGENT_STOP_AT,
      "the main agent reported its own end before the replay"
    );

    await endSession(lifecycle);

    const after = await getAgent(store, MAIN_AGENT_ID);
    assert.equal(after?.status, "error");
    assert.equal(
      after?.ended_at,
      SUBAGENT_STOP_AT,
      "an already-terminal main agent keeps the end it reported"
    );
    assert.notEqual(after?.ended_at, NOW);
  } finally {
    await close();
  }
});

test("ISS-7658: an untyped agent is still closed by the terminal SessionEnd", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const { lifecycle } = errorEndingLifecycle(prisma);
    await openSession(lifecycle);
    await store.query(
      "INSERT INTO agents (id, session_id, name, type, status, started_at, updated_at) VALUES ($1, $2, 'legacy untyped agent', NULL, 'working', $3, $3)",
      ["iss7658-untyped", SESSION_ID, SUBAGENT_STOP_AT]
    );
    const seeded = await store.query<{ type: string | null; status: string }>(
      "SELECT type, status FROM agents WHERE id = $1",
      ["iss7658-untyped"]
    );
    assert.equal(
      seeded.rows[0]?.type,
      null,
      "the fixture row really is untyped"
    );
    assert.equal(seeded.rows[0]?.status, "working");

    await endSession(lifecycle);

    const after = await getAgent(store, "iss7658-untyped");
    assert.notEqual(
      after?.status,
      "working",
      "no agent of a terminal session may still be running, typed or not"
    );
    assert.equal(
      after?.status,
      "completed",
      "an untyped agent is closed by the non-main statement, not left behind by both"
    );
    assert.equal(after?.ended_at, NOW);
  } finally {
    await close();
  }
});
