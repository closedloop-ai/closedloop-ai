import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const SESSION_ID = "iss5107-session";
const MAIN_AGENT_ID = `${SESSION_ID}-main`;
const FIRST_SPAWN_TOOL_USE_ID = "toolu_first_delegation";
const SECOND_SPAWN_TOOL_USE_ID = "toolu_second_delegation";
const FIRST_SUBAGENT_ID = `${SESSION_ID}-sub-${FIRST_SPAWN_TOOL_USE_ID}`;
const SECOND_SUBAGENT_ID = `${SESSION_ID}-sub-${SECOND_SPAWN_TOOL_USE_ID}`;

const HOOK_ONLY_EVENT_TYPE = "Notification";

const DROP_REPORT_RE = /reference\(s\) with no agents row/;

type DanglingRow = { id: string; agent_id: string };
type IdRow = { id: string };

function sessionSpawning(spawnToolUseId: string): NormalizedSession {
  return makePopulatedSession({
    sessionId: SESSION_ID,
    toolUses: [
      {
        name: "Task",
        timestamp: "2026-06-07T10:00:10.000Z",
        resultTimestamp: "2026-06-07T10:00:20.000Z",
        id: spawnToolUseId,
        input: { subagent_type: "explorer", prompt: "look around" },
      },
    ],
  });
}

async function seedHookEvent(
  db: SqliteAgentDatabase,
  eventId: string,
  agentId: string
): Promise<void> {
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO events (id, session_id, agent_id, event_type, tool_name, summary, data, created_at)
         VALUES ($1, $2, $3, $4, NULL, NULL, NULL, $5)`,
      eventId,
      SESSION_ID,
      agentId,
      HOOK_ONLY_EVENT_TYPE,
      "2026-06-07T10:00:15.000Z"
    )
  );
}

function danglingEventRows(db: SqliteAgentDatabase): Promise<DanglingRow[]> {
  return db.prisma.client.$queryRawUnsafe<DanglingRow[]>(
    `SELECT e.id, e.agent_id FROM events e
       WHERE e.session_id = $1 AND e.agent_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.id = e.agent_id)`,
    SESSION_ID
  );
}

function agentIds(db: SqliteAgentDatabase): Promise<IdRow[]> {
  return db.prisma.client.$queryRawUnsafe<IdRow[]>(
    "SELECT id FROM agents WHERE session_id = $1 ORDER BY id",
    SESSION_ID
  );
}

function eventIds(db: SqliteAgentDatabase): Promise<IdRow[]> {
  return db.prisma.client.$queryRawUnsafe<IdRow[]>(
    "SELECT id FROM events WHERE session_id = $1 ORDER BY id",
    SESSION_ID
  );
}

test("ISS-5107: a reimport that drops a subagent takes its events with it", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5107-"));
  const logLines: string[] = [];
  const db = await openTestDb(dir, { log: (line) => logLines.push(line) });
  try {
    await db.importer.importSession(
      sessionSpawning(FIRST_SPAWN_TOOL_USE_ID),
      "claude"
    );

    assert.deepEqual(
      (await agentIds(db)).map((row) => row.id),
      [MAIN_AGENT_ID, FIRST_SUBAGENT_ID]
    );

    await seedHookEvent(db, "hook-on-subagent", FIRST_SUBAGENT_ID);
    await seedHookEvent(db, "hook-on-main", MAIN_AGENT_ID);

    await db.importer.importSession(
      sessionSpawning(SECOND_SPAWN_TOOL_USE_ID),
      "claude"
    );

    assert.deepEqual(
      (await agentIds(db)).map((row) => row.id),
      [MAIN_AGENT_ID, SECOND_SUBAGENT_ID]
    );

    assert.deepEqual(
      await danglingEventRows(db),
      [],
      "an events.agent_id points at a deleted agents row"
    );

    const survivors = (await eventIds(db)).map((row) => row.id);
    assert.ok(
      survivors.includes("hook-on-main"),
      `main-agent hook event was swept: ${survivors.join(", ")}`
    );
    assert.ok(
      !survivors.includes("hook-on-subagent"),
      "the dropped subagent's hook event outlived its agents row"
    );

    assert.deepEqual(
      logLines.filter((line) => DROP_REPORT_RE.test(line)),
      [],
      "ISS-5098 drop report fired during the scenario"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5107: a reimport that RETAINS a subagent keeps that agent's hook rows", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5107-retain-"));
  const db = await openTestDb(dir);
  try {
    await db.importer.importSession(
      sessionSpawning(FIRST_SPAWN_TOOL_USE_ID),
      "claude"
    );
    await seedHookEvent(db, "hook-on-retained", FIRST_SUBAGENT_ID);

    await db.importer.importSession(
      sessionSpawning(FIRST_SPAWN_TOOL_USE_ID),
      "claude"
    );

    assert.deepEqual(
      (await agentIds(db)).map((row) => row.id),
      [MAIN_AGENT_ID, FIRST_SUBAGENT_ID]
    );

    assert.ok(
      (await eventIds(db)).map((row) => row.id).includes("hook-on-retained"),
      "a retained subagent's hook row was swept by the reimport"
    );
    assert.deepEqual(
      await danglingEventRows(db),
      [],
      "an events.agent_id points at a deleted agents row"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
