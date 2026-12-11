import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, test } from "vitest";
import type { AgentComponentInvocationCandidate } from "../src/main/database/component-invocation-row-writer.js";
import { insertInvocationRows } from "../src/main/database/component-invocation-row-writer.js";
import {
  deriveAgentComponentInvocationCandidates,
  ensureStoredAgentComponentInvocations,
  rebuildAgentComponentInvocationsFromStoredRows,
} from "../src/main/database/component-invocations.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-08-04T17:00:00.000Z";
const MAIN_AGENT_ID = "main-agent";
const MISSING_AGENT_ID = "session-orphan-sub-toolu_never_inserted";
const DROPPED_AGENT_REPORT = /dropped 1 agent_id/;
const MISSING_AGENT_IN_REPORT = new RegExp(MISSING_AGENT_ID);
const TARGET_DATA_REVISION = 1;

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

function openDb(dir: string): Promise<Db> {
  return openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
}

function toolSession(sessionId: string): ReturnType<typeof makeSession> {
  return makeSession({
    sessionId,
    startedAt: NOW,
    endedAt: "2026-08-04T17:05:00.000Z",
    toolUses: [
      {
        id: "toolu_read_1",
        providerToolUseId: "toolu_read_1",
        name: "Read",
        kind: "builtin",
        timestamp: "2026-08-04T17:00:01.000Z",
      },
    ],
  });
}

function agentColumns(
  db: Db,
  sessionId: string
): Promise<{ agent_id: string | null; parent_agent_id: string | null }[]> {
  return db.prisma.client.$queryRawUnsafe<
    { agent_id: string | null; parent_agent_id: string | null }[]
  >(
    `SELECT agent_id, parent_agent_id
       FROM agent_component_invocations
      WHERE session_id = $1
      ORDER BY sequence`,
    sessionId
  );
}

async function seedSession(
  db: Db,
  sessionId: string
): Promise<AgentComponentInvocationCandidate> {
  await db.importer.importSession(toolSession(sessionId), "claude");
  await db.run(
    "DELETE FROM agent_component_invocations WHERE session_id = $1",
    sessionId
  );
  const candidates = deriveAgentComponentInvocationCandidates(
    toolSession(sessionId),
    MAIN_AGENT_ID,
    NOW
  );
  const candidate = candidates[0];
  if (!candidate) {
    throw new Error("expected one derived candidate for the Read tool use");
  }
  return candidate;
}

async function seedOrphanStoredEvent(db: Db, sessionId: string): Promise<void> {
  await db.importer.importSession(toolSession(sessionId), "claude");
  await db.run(
    "DELETE FROM agent_component_invocations WHERE session_id = $1",
    sessionId
  );
  await db.run(
    "UPDATE events SET agent_id = $1 WHERE session_id = $2 AND tool_name IS NOT NULL",
    MISSING_AGENT_ID,
    sessionId
  );
  const orphaned = await db.prisma.client.$queryRawUnsafe<{ n: number }[]>(
    `SELECT COUNT(*) AS n FROM events
      WHERE session_id = $1 AND agent_id = $2`,
    sessionId,
    MISSING_AGENT_ID
  );
  if (Number(orphaned[0]?.n ?? 0) !== 1) {
    throw new Error(
      "the stored path must see exactly one orphan-referencing tool event"
    );
  }
}

describe("ISS-5098 orphan agent reference does not abort the invocation insert", () => {
  test("an agent_id with no agents row is nulled, not thrown", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-5098-agent-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-5098-orphan-agent";
      const candidate = await seedSession(db, sessionId);
      const existing = await db.prisma.client.$queryRawUnsafe<{ id: string }[]>(
        "SELECT id FROM agents WHERE id = $1",
        MISSING_AGENT_ID
      );
      assert.equal(existing.length, 0, "the orphan id must not exist");
      const messages: string[] = [];

      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          insertInvocationRows(
            tx,
            sessionId,
            [
              {
                ...candidate,
                agentId: MISSING_AGENT_ID,
                parentAgentId: null,
                localComponentId: null,
                localComponentVersionId: null,
              },
            ],
            (message) => messages.push(message)
          )
        )
      );

      const rows = await agentColumns(db, sessionId);
      assert.equal(rows.length, 1, "the invocation row still lands");
      assert.equal(rows[0]?.agent_id, null, "the unsatisfiable id is nulled");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a parent_agent_id with no agents row is nulled, not thrown", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-5098-parent-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-5098-orphan-parent";
      const candidate = await seedSession(db, sessionId);
      const messages: string[] = [];

      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          insertInvocationRows(
            tx,
            sessionId,
            [
              {
                ...candidate,
                agentId: null,
                parentAgentId: MISSING_AGENT_ID,
                localComponentId: null,
                localComponentVersionId: null,
              },
            ],
            (message) => messages.push(message)
          )
        )
      );

      const rows = await agentColumns(db, sessionId);
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.parent_agent_id, null);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a resolvable agent id is preserved — the guard must not over-null", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-5098-keep-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-5098-real-agent";
      const candidate = await seedSession(db, sessionId);
      const agents = await db.prisma.client.$queryRawUnsafe<{ id: string }[]>(
        "SELECT id FROM agents WHERE session_id = $1 ORDER BY id LIMIT 1",
        sessionId
      );
      const realAgentId = agents[0]?.id;
      assert.ok(realAgentId, "the imported session must have an agents row");
      const messages: string[] = [];

      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          insertInvocationRows(
            tx,
            sessionId,
            [
              {
                ...candidate,
                agentId: realAgentId,
                parentAgentId: null,
                localComponentId: null,
                localComponentVersionId: null,
              },
            ],
            (message) => messages.push(message)
          )
        )
      );

      const rows = await agentColumns(db, sessionId);
      assert.equal(rows[0]?.agent_id, realAgentId, "real attribution survives");
      assert.deepEqual(messages, [], "a preserved reference reports nothing");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the dropped reference is reported, not swallowed", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-5098-report-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-5098-report";
      const candidate = await seedSession(db, sessionId);
      const messages: string[] = [];

      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          insertInvocationRows(
            tx,
            sessionId,
            [
              {
                ...candidate,
                agentId: MISSING_AGENT_ID,
                parentAgentId: null,
                localComponentId: null,
                localComponentVersionId: null,
              },
            ],
            (message) => messages.push(message)
          )
        )
      );

      assert.equal(messages.length, 1, "exactly one report per insert");
      assert.match(messages[0] ?? "", DROPPED_AGENT_REPORT);
      assert.match(messages[0] ?? "", MISSING_AGENT_IN_REPORT);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the legacy stored bootstrap reports the drop it commits", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-5098-bootstrap-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-5098-bootstrap";
      await seedOrphanStoredEvent(db, sessionId);
      const messages: string[] = [];

      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          ensureStoredAgentComponentInvocations(tx, [sessionId], NOW, (m) =>
            messages.push(m)
          )
        )
      );

      const rows = await agentColumns(db, sessionId);
      assert.equal(rows.length, 1, "the bootstrapped row still lands");
      assert.equal(rows[0]?.agent_id, null, "the orphan reference is dropped");
      assert.equal(messages.length, 1, "the bootstrap reports its drop");
      assert.match(messages[0] ?? "", DROPPED_AGENT_REPORT);
      assert.match(messages[0] ?? "", MISSING_AGENT_IN_REPORT);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the stored-row rebuild reports the drop it commits", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-5098-rebuild-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-5098-rebuild";
      await seedOrphanStoredEvent(db, sessionId);
      const messages: string[] = [];

      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          rebuildAgentComponentInvocationsFromStoredRows(
            tx,
            sessionId,
            TARGET_DATA_REVISION,
            NOW,
            (m) => messages.push(m)
          )
        )
      );

      const rows = await agentColumns(db, sessionId);
      assert.equal(rows.length, 1, "the rebuilt row still lands");
      assert.equal(rows[0]?.agent_id, null, "the orphan reference is dropped");
      assert.equal(messages.length, 1, "the rebuild reports its drop");
      assert.match(messages[0] ?? "", DROPPED_AGENT_REPORT);
      assert.match(messages[0] ?? "", MISSING_AGENT_IN_REPORT);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
