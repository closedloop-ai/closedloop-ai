import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ComponentResolvedState } from "@repo/api/src/types/agent-component";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { staleRebuildFromStoredRows } from "./helpers/stored-rebuild.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-07-22T17:00:00.000Z";
const INVOKED_AT = "2026-07-22T17:00:01.000Z";
const SKILL_KEY = "review";
const COMMAND_KEY = "/review";

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

describe("ISS-4778 stored-row skill/command shadow suppression", () => {
  test("the stored-row rebuild suppresses a slash-invoked skill's phantom command", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-stored-shadow-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-stored-shadow";
      await db.importer.importSession(
        slashInvokedSkillSession(sessionId),
        "claude"
      );
      assert.deepEqual(await storedSlashCommandNames(db, sessionId), [
        COMMAND_KEY,
      ]);

      const rebuilt = await staleRebuildFromStoredRows(db, sessionId);

      assert.equal(rebuilt.rebuilt, true);
      assert.deepEqual(await commandInvocationKeys(db, sessionId), []);
      assert.deepEqual(await commandComponentKeys(db), []);
      assert.deepEqual(await commandUsageKeys(db, sessionId), []);
      assert.deepEqual(await skillInvocationKeys(db, sessionId), [SKILL_KEY]);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the stored-row rebuild keeps a RESOLVED command that shares a skill's bare name", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-stored-resolved-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-stored-resolved";
      await db.importer.importSession(
        slashInvokedSkillSession(sessionId),
        "claude"
      );
      await db.run(
        `INSERT INTO agent_components
           (id, component_kind, external_id, component_key, resolved_state,
            content, first_seen_at, last_seen_at)
         VALUES ($1, $2, $3, $3, $4, '# Review', $5, $5)`,
        "component-command-review",
        AgentComponentInvocationKind.Command,
        COMMAND_KEY,
        ComponentResolvedState.Resolved,
        NOW
      );

      const rebuilt = await staleRebuildFromStoredRows(db, sessionId);

      assert.equal(rebuilt.rebuilt, true);
      assert.deepEqual(await commandInvocationKeys(db, sessionId), [
        COMMAND_KEY,
      ]);
      assert.deepEqual(await commandUsageKeys(db, sessionId), [COMMAND_KEY]);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function openDb(dir: string): Promise<Db> {
  return openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
}

function slashInvokedSkillSession(
  sessionId: string
): ReturnType<typeof makeSession> {
  return makeSession({
    sessionId,
    startedAt: NOW,
    endedAt: "2026-07-22T17:05:00.000Z",
    messages: [{ role: "human", timestamp: INVOKED_AT, text: COMMAND_KEY }],
    slashCommands: [{ name: COMMAND_KEY, timestamp: INVOKED_AT }],
    skills: [
      {
        name: SKILL_KEY,
        timestamp: INVOKED_AT,
        providerToolUseId: "toolu_review",
      },
    ],
    toolUses: [
      {
        name: "Skill",
        kind: "harness" as const,
        id: "toolu_review",
        providerToolUseId: "toolu_review",
        skillName: SKILL_KEY,
        timestamp: INVOKED_AT,
      },
    ],
  });
}

async function storedSlashCommandNames(
  db: Db,
  sessionId: string
): Promise<string[]> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { metadata: string | null }[]
  >("SELECT metadata FROM sessions WHERE id = $1", sessionId);
  const parsed: unknown = JSON.parse(rows[0]?.metadata ?? "{}");
  const commands =
    parsed && typeof parsed === "object" && "slashCommands" in parsed
      ? parsed.slashCommands
      : null;
  return Array.isArray(commands)
    ? commands.map((command) => String((command as { name: string }).name))
    : [];
}

function invocationKeysOfKind(
  db: Db,
  sessionId: string,
  componentKind: string
): Promise<string[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ component_key: string }[]>(
      "SELECT component_key FROM agent_component_invocations WHERE session_id = $1 AND component_kind = $2 ORDER BY component_key",
      sessionId,
      componentKind
    )
    .then((rows) => rows.map((row) => row.component_key));
}

function commandInvocationKeys(db: Db, sessionId: string): Promise<string[]> {
  return invocationKeysOfKind(
    db,
    sessionId,
    AgentComponentInvocationKind.Command
  );
}

function skillInvocationKeys(db: Db, sessionId: string): Promise<string[]> {
  return invocationKeysOfKind(
    db,
    sessionId,
    AgentComponentInvocationKind.Skill
  );
}

function commandComponentKeys(db: Db): Promise<string[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ component_key: string }[]>(
      "SELECT component_key FROM agent_components WHERE component_kind = $1 ORDER BY component_key",
      AgentComponentInvocationKind.Command
    )
    .then((rows) => rows.map((row) => row.component_key));
}

function commandUsageKeys(db: Db, sessionId: string): Promise<string[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ component_key: string }[]>(
      "SELECT component_key FROM agent_component_session_usage WHERE session_id = $1 AND component_kind = $2 ORDER BY component_key",
      sessionId,
      AgentComponentInvocationKind.Command
    )
    .then((rows) => rows.map((row) => row.component_key));
}
