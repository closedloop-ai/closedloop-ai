import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { makeSession as baseSession } from "./normalized-session-test-utils.js";

const NOW = "2026-07-10T12:00:00.000Z";
const OLD_FILE_MTIME_MS = Date.parse("2026-07-01T12:00:00.000Z");
const STARTED_AT = "2026-07-01T12:00:00.000Z";
const ASSISTANT_TS = "2026-07-01T12:03:00.000Z";
const ENDED_AT = "2026-07-01T12:05:30.000Z";

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

async function openDb(dir: string): Promise<Db> {
  return await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
}

function fixture(sessionId: string): NormalizedSession {
  return baseSession({
    sessionId,
    cwd: "/sandbox/project",
    model: "claude-opus-4-5",
    startedAt: STARTED_AT,
    endedAt: ENDED_AT,
    fileModifiedAt: OLD_FILE_MTIME_MS,
    userMessages: 1,
    assistantMessages: 1,
    messages: [{ role: "assistant", timestamp: ASSISTANT_TS, text: "hello" }],
  });
}

async function countSessionRows(db: Db, sessionId: string): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<Array<{ n: number }>>(
    "SELECT COUNT(*) AS n FROM sessions WHERE id = $1",
    sessionId
  );
  return Number(rows[0]?.n ?? 0);
}

async function countMainAgentRows(db: Db, sessionId: string): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<Array<{ n: number }>>(
    "SELECT COUNT(*) AS n FROM agents WHERE session_id = $1 AND type = 'main'",
    sessionId
  );
  return Number(rows[0]?.n ?? 0);
}

async function querySessionStatus(
  db: Db,
  sessionId: string
): Promise<string | undefined> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ status: string }>
  >("SELECT status FROM sessions WHERE id = $1", sessionId);
  return rows[0]?.status;
}

async function queryMainAgent(
  db: Db,
  sessionId: string
): Promise<
  { session_id: string; current_tool: string | null; type: string } | undefined
> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ session_id: string; current_tool: string | null; type: string }>
  >(
    "SELECT session_id, current_tool, type FROM agents WHERE id = $1",
    `${sessionId}-main`
  );
  return rows[0];
}

async function countAgentRowsById(db: Db, agentId: string): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<Array<{ n: number }>>(
    "SELECT COUNT(*) AS n FROM agents WHERE id = $1",
    agentId
  );
  return Number(rows[0]?.n ?? 0);
}

test("re-import of a session whose main-agent row survived a cleared session row succeeds (ISS-4476: no UNIQUE agents.id abort)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "reimport-orphan-agent-"));
  const db = await openDb(dir);
  try {
    const sessionId = "sess-orphan-agent";

    const first = await db.importer.importSession(fixture(sessionId), "claude");
    assert.notEqual(first.failed, true);
    assert.equal(await countMainAgentRows(db, sessionId), 1);

    await db.prisma.write((tx) =>
      tx.$executeRawUnsafe("PRAGMA foreign_keys=OFF")
    );
    await db.prisma.write((tx) =>
      tx.$executeRawUnsafe("DELETE FROM sessions WHERE id = $1", sessionId)
    );
    await db.prisma.write((tx) =>
      tx.$executeRawUnsafe("PRAGMA foreign_keys=ON")
    );
    await db.prisma.write((tx) =>
      tx.$executeRawUnsafe(
        "UPDATE agents SET current_tool = $1 WHERE id = $2",
        "Bash",
        `${sessionId}-main`
      )
    );
    assert.equal(await countSessionRows(db, sessionId), 0);
    assert.equal(
      await countMainAgentRows(db, sessionId),
      1,
      "the -main agent row must survive the session delete (FK cascade bypassed) to reproduce the collision"
    );

    const second = await db.importer.importSession(
      fixture(sessionId),
      "claude"
    );
    assert.notEqual(
      second.failed,
      true,
      "re-import must not fail on the pre-existing same-session agent id"
    );

    assert.equal(await countSessionRows(db, sessionId), 1);
    assert.equal(await countMainAgentRows(db, sessionId), 1);
    assert.equal(await querySessionStatus(db, sessionId), "inactive");
    const recovered = await queryMainAgent(db, sessionId);
    assert.equal(
      recovered?.current_tool,
      null,
      "recovery must reset current_tool so a mid-tool row cannot publish a stale tool"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4476: a cross-session agents.id collision fails closed and does not reparent the foreign row", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "reimport-cross-session-"));
  const db = await openDb(dir);
  try {
    const victimSessionId = "sess-victim";
    const attackerSessionId = "sess-attacker";
    const collidingId = `${victimSessionId}-main`;

    const attacker = await db.importer.importSession(
      fixture(attackerSessionId),
      "claude"
    );
    assert.notEqual(attacker.failed, true);
    await db.prisma.write((tx) =>
      tx.$executeRawUnsafe(
        `INSERT INTO agents (id, session_id, name, type, subagent_type, status, task, current_tool, started_at, updated_at, ended_at, parent_agent_id, metadata)
         VALUES ($1, $2, 'sub', 'subagent', NULL, 'completed', NULL, NULL, $3, $3, $3, NULL, NULL)`,
        collidingId,
        attackerSessionId,
        STARTED_AT
      )
    );

    const victim = await db.importer.importSession(
      fixture(victimSessionId),
      "claude"
    );
    assert.equal(
      victim.failed,
      true,
      "a mis-owned agents.id collision must fail closed, not reparent"
    );

    const colliding = await queryMainAgent(db, victimSessionId);
    assert.equal(colliding?.session_id, attackerSessionId);
    assert.equal(colliding?.type, "subagent");
    assert.equal(await countAgentRowsById(db, collidingId), 1);
    assert.equal(await countSessionRows(db, victimSessionId), 0);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("importing the same session twice is idempotent (no throw, single spine row set)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "reimport-twice-"));
  const db = await openDb(dir);
  try {
    const sessionId = "sess-reimport-twice";

    const first = await db.importer.importSession(fixture(sessionId), "claude");
    assert.notEqual(first.failed, true);
    const second = await db.importer.importSession(
      fixture(sessionId),
      "claude"
    );
    assert.notEqual(second.failed, true);

    assert.equal(await countSessionRows(db, sessionId), 1);
    assert.equal(await countMainAgentRows(db, sessionId), 1);
    assert.equal(await querySessionStatus(db, sessionId), "inactive");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-12036: a byte-identical re-import reports `unchanged`, and the first import does not", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "reimport-unchanged-"));
  const db = await openDb(dir);
  try {
    const sessionId = "sess-reimport-unchanged";

    const first = await db.importer.importSession(fixture(sessionId), "claude");
    assert.notEqual(
      first.unchanged,
      true,
      "the first import wrote the session's rows, so nothing about it was unchanged"
    );

    const second = await db.importer.importSession(
      fixture(sessionId),
      "claude"
    );
    assert.equal(second.skipped, true);
    assert.equal(
      second.unchanged,
      true,
      "re-importing the identical session wrote nothing and says so"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
