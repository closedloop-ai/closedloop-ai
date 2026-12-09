import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { makeSession } from "./normalized-session-test-utils.js";
import { ROLLUP_OPTS } from "./rollup-options-test-utils.js";

const NOW = "2026-06-20T12:00:00.000Z";

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

function openDb(dir: string): Promise<Db> {
  return openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
}

function queryUsage(
  db: Db,
  sessionId: string,
  kind?: string
): Promise<
  Array<{
    component_kind: string;
    component_key: string;
    invocations: number;
    error_count: number;
    agent_component_id: string | null;
  }>
> {
  const kindClause = kind ? `AND component_kind = '${kind}'` : "";
  return db.prisma.client.$queryRawUnsafe<
    Array<{
      component_kind: string;
      component_key: string;
      invocations: number;
      error_count: number;
      agent_component_id: string | null;
    }>
  >(
    `SELECT component_kind, component_key, invocations, error_count, agent_component_id
     FROM agent_component_session_usage
     WHERE session_id = $1 ${kindClause}
     ORDER BY component_kind, component_key`,
    sessionId
  );
}

async function countUsage(db: Db, sessionId: string): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<[{ n: number }]>(
    "SELECT COUNT(*) AS n FROM agent_component_session_usage WHERE session_id = $1",
    sessionId
  );
  return Number(rows[0]?.n ?? 0);
}

function queryComponent(
  db: Db,
  kind: string,
  key: string
): Promise<
  Array<{
    id: string;
    component_kind: string;
    component_key: string;
    first_seen_at: string | null;
    last_seen_at: string | null;
  }>
> {
  return db.prisma.client.$queryRawUnsafe<
    Array<{
      id: string;
      component_kind: string;
      component_key: string;
      first_seen_at: string | null;
      last_seen_at: string | null;
    }>
  >(
    `SELECT id, component_kind, component_key, first_seen_at, last_seen_at
     FROM agent_components
     WHERE component_kind = $1 AND component_key = $2`,
    kind,
    key
  );
}

async function insertSessionWithEvents(
  db: Db,
  sessionId: string,
  harness: string,
  events: Array<{
    id: string;
    agentId: string;
    eventType: string;
    toolName: string | null;
    data: Record<string, unknown> | null;
    createdAt: string;
  }>
): Promise<void> {
  const mainAgentId = `${sessionId}:main`;
  await db.run(
    `INSERT OR IGNORE INTO sessions (id, status, harness, started_at, updated_at, billing_mode)
     VALUES ($1, 'completed', $2, $3, $3, 'metered_api')`,
    sessionId,
    harness,
    NOW
  );
  await db.run(
    `INSERT OR IGNORE INTO agents (id, session_id, type, name, status, started_at, updated_at)
     VALUES ($1, $2, 'main', 'Main', 'completed', $3, $3)`,
    mainAgentId,
    sessionId,
    NOW
  );
  for (const evt of events) {
    await db.run(
      `INSERT OR IGNORE INTO events
         (id, session_id, agent_id, event_type, tool_name, data, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      evt.id,
      sessionId,
      evt.agentId ?? mainAgentId,
      evt.eventType,
      evt.toolName,
      evt.data ? JSON.stringify(evt.data) : null,
      evt.createdAt
    );
  }
}

describe("session-analytics-rollup component usage materialization (T-10.8)", () => {
  test("built-in tool (Read) produces a tool usage row and a component existence row", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-tool-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-builtin-tool";
      const mainAgentId = `${sessionId}:main`;
      await insertSessionWithEvents(db, sessionId, "claude", [
        {
          id: `${sessionId}-evt-1`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "Read",
          data: { tool_name: "Read" },
          createdAt: NOW,
        },
        {
          id: `${sessionId}-evt-2`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "Read",
          data: { tool_name: "Read" },
          createdAt: NOW,
        },
      ]);

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const usage = await queryUsage(db, sessionId, "tool");
      assert.equal(usage.length, 1, "one tool usage row");
      assert.equal(usage[0]?.component_kind, "tool");
      assert.equal(usage[0]?.component_key, "Read");
      assert.equal(usage[0]?.invocations, 2, "two invocations counted");

      const comp = await queryComponent(db, "tool", "Read");
      assert.equal(comp.length, 1, "one agent_components row for tool/Read");
      assert.ok(comp[0]?.id, "id is set");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("MCP tool (mcp__server__method) produces kind=mcp with server name as key", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-mcp-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-mcp-tool";
      const mainAgentId = `${sessionId}:main`;
      await insertSessionWithEvents(db, sessionId, "claude", [
        {
          id: `${sessionId}-evt-1`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "mcp__myserver__do_thing",
          data: { tool_name: "mcp__myserver__do_thing", mcpServer: "myserver" },
          createdAt: NOW,
        },
      ]);

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const usage = await queryUsage(db, sessionId, "mcp");
      assert.equal(usage.length, 1, "one mcp usage row");
      assert.equal(usage[0]?.component_kind, "mcp");
      assert.equal(
        usage[0]?.component_key,
        "myserver",
        "component_key is the mcpServer name"
      );

      const comp = await queryComponent(db, "mcp", "myserver");
      assert.equal(comp.length, 1, "existence row for mcp/myserver");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("harness tool (data.kind='harness') buckets as orchestration, not tool (FEA-2642)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-orch-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-orchestration";
      const mainAgentId = `${sessionId}:main`;
      await insertSessionWithEvents(db, sessionId, "claude", [
        {
          id: `${sessionId}-evt-1`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "ToolSearch",
          data: { tool_name: "ToolSearch", kind: "harness" },
          createdAt: NOW,
        },
        {
          id: `${sessionId}-evt-2`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "ToolSearch",
          data: { tool_name: "ToolSearch", kind: "harness" },
          createdAt: NOW,
        },
        {
          id: `${sessionId}-evt-3`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "Read",
          data: { tool_name: "Read", kind: "builtin" },
          createdAt: NOW,
        },
      ]);

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const orch = await queryUsage(db, sessionId, "orchestration");
      assert.equal(orch.length, 1, "one orchestration usage row");
      assert.equal(orch[0]?.component_kind, "orchestration");
      assert.equal(orch[0]?.component_key, "ToolSearch");
      assert.equal(orch[0]?.invocations, 2, "both harness calls counted");

      const tool = await queryUsage(db, sessionId, "tool");
      assert.equal(tool.length, 1, "one tool usage row (Read only)");
      assert.equal(tool[0]?.component_key, "Read");

      const comp = await queryComponent(db, "orchestration", "ToolSearch");
      assert.equal(
        comp.length,
        1,
        "existence row for orchestration/ToolSearch"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("legacy tool event without data.kind stays in the tool bucket (FEA-2642 back-compat)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-orch-legacy-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-orch-legacy";
      const mainAgentId = `${sessionId}:main`;
      await insertSessionWithEvents(db, sessionId, "claude", [
        {
          id: `${sessionId}-evt-1`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "ToolSearch",
          data: { tool_name: "ToolSearch" },
          createdAt: NOW,
        },
      ]);

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const orch = await queryUsage(db, sessionId, "orchestration");
      assert.equal(orch.length, 0, "no orchestration row without data.kind");
      const tool = await queryUsage(db, sessionId, "tool");
      assert.equal(
        tool.length,
        1,
        "legacy row falls through to the tool bucket"
      );
      assert.equal(tool[0]?.component_key, "ToolSearch");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("import path persists tool kind so harness tools roll up as orchestration (FEA-2642)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-orch-e2e-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-orch-e2e";
      await db.importer.importSession(
        makeSession({
          sessionId,
          startedAt: NOW,
          endedAt: "2026-06-20T12:05:00.000Z",
          toolUses: [
            { name: "Workflow", kind: "harness", timestamp: NOW },
            { name: "Read", kind: "builtin", timestamp: NOW },
          ],
        }),
        "claude"
      );

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const orch = await queryUsage(db, sessionId, "orchestration");
      assert.equal(orch.length, 1, "Workflow rolled up as orchestration");
      assert.equal(orch[0]?.component_key, "Workflow");

      const tool = await queryUsage(db, sessionId, "tool");
      assert.equal(tool.length, 1, "Read stayed in the tool bucket");
      assert.equal(tool[0]?.component_key, "Read");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("Skill tool call produces a skill usage row keyed by data.skillName", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-skill-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-skill";
      const mainAgentId = `${sessionId}:main`;
      await insertSessionWithEvents(db, sessionId, "claude", [
        {
          id: `${sessionId}-evt-1`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "Skill",
          data: { tool_name: "Skill", skillName: "myskill" },
          createdAt: NOW,
        },
        {
          id: `${sessionId}-evt-2`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "Skill",
          data: { tool_name: "Skill", skillName: "myskill" },
          createdAt: NOW,
        },
      ]);

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const usage = await queryUsage(db, sessionId, "skill");
      assert.equal(usage.length, 1, "one skill usage row");
      assert.equal(usage[0]?.component_kind, "skill");
      assert.equal(usage[0]?.component_key, "myskill");
      assert.equal(usage[0]?.invocations, 2, "both Skill calls counted");

      const toolUsage = await queryUsage(db, sessionId, "tool");
      assert.equal(
        toolUsage.length,
        0,
        "Skill is routed to the skill bucket, not counted as a generic tool"
      );

      const comp = await queryComponent(db, "skill", "myskill");
      assert.equal(comp.length, 1, "existence row for skill/myskill");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("live-hook Skill event is classified via data.tool_input.skill (no skillName)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-skill-hook-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-skill-hook";
      const mainAgentId = `${sessionId}:main`;
      await insertSessionWithEvents(db, sessionId, "claude", [
        {
          id: `${sessionId}-evt-1`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "Skill",
          data: { tool_name: "Skill", tool_input: { skill: "hookskill" } },
          createdAt: NOW,
        },
      ]);

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const usage = await queryUsage(db, sessionId, "skill");
      assert.equal(usage.length, 1, "one skill usage row from the live hook");
      assert.equal(usage[0]?.component_kind, "skill");
      assert.equal(usage[0]?.component_key, "hookskill");
      assert.equal(usage[0]?.invocations, 1, "the Skill call is counted");

      const toolUsage = await queryUsage(db, sessionId, "tool");
      assert.equal(
        toolUsage.length,
        0,
        "live-hook Skill is routed to the skill bucket, not the tool bucket"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a /foo slash-command prompt is counted once as a command, never as a skill (FEA-3048)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-slash-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-slash-cmd";
      await db.run(
        `INSERT OR IGNORE INTO sessions (id, status, harness, started_at, updated_at, billing_mode, metadata)
         VALUES ($1, 'completed', 'claude', $2, $2, 'metered_api', $3)`,
        sessionId,
        NOW,
        JSON.stringify({ slashCommands: [{ name: "xyz", timestamp: NOW }] })
      );
      const mainAgentId = `${sessionId}:main`;
      await db.run(
        `INSERT OR IGNORE INTO agents (id, session_id, type, name, status, started_at, updated_at)
         VALUES ($1, $2, 'main', 'Main', 'completed', $3, $3)`,
        mainAgentId,
        sessionId,
        NOW
      );
      await db.run(
        `INSERT OR IGNORE INTO events
           (id, session_id, agent_id, event_type, tool_name, data, created_at)
         VALUES ($1, $2, $3, 'UserPromptSubmit', NULL, $4, $5)`,
        `${sessionId}-evt-1`,
        sessionId,
        mainAgentId,
        JSON.stringify({ prompt: "/xyz do the thing" }),
        NOW
      );

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const commandUsage = await queryUsage(db, sessionId, "command");
      const skillUsage = await queryUsage(db, sessionId, "skill");
      assert.equal(commandUsage.length, 1, "one command usage row");
      assert.equal(commandUsage[0]?.component_key, "/xyz");
      assert.equal(
        skillUsage.length,
        0,
        "the /xyz prompt matcher no longer fires — it is a command, not a skill"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("slash command in slashCommands metadata produces a command usage row", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-cmd-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-cmd";
      await db.run(
        `INSERT OR IGNORE INTO sessions (id, status, harness, started_at, updated_at, billing_mode, metadata)
         VALUES ($1, 'completed', 'claude', $2, $2, 'metered_api', $3)`,
        sessionId,
        NOW,
        JSON.stringify({
          slashCommands: [
            { name: "review", timestamp: NOW },
            { name: "review", timestamp: NOW },
          ],
        })
      );
      const mainAgentId = `${sessionId}:main`;
      await db.run(
        `INSERT OR IGNORE INTO agents (id, session_id, type, name, status, started_at, updated_at)
         VALUES ($1, $2, 'main', 'Main', 'completed', $3, $3)`,
        mainAgentId,
        sessionId,
        NOW
      );

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const usage = await queryUsage(db, sessionId, "command");
      assert.equal(
        usage.length,
        1,
        "one command usage row (deduplicated by name)"
      );
      assert.equal(usage[0]?.component_kind, "command");
      assert.equal(usage[0]?.component_key, "/review");

      const comp = await queryComponent(db, "command", "/review");
      assert.equal(comp.length, 1, "existence row for command//review");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("first import of a /cmd prompt that is also a slashCommand is counted ONCE as a command, not double-counted as a skill (FEA-2923)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-dblcount-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-double-count";
      await db.run(
        `INSERT OR IGNORE INTO sessions (id, status, harness, started_at, updated_at, billing_mode, metadata)
         VALUES ($1, 'completed', 'claude', $2, $2, 'metered_api', $3)`,
        sessionId,
        NOW,
        JSON.stringify({ slashCommands: [{ name: "review", timestamp: NOW }] })
      );
      const mainAgentId = `${sessionId}:main`;
      await db.run(
        `INSERT OR IGNORE INTO agents (id, session_id, type, name, status, started_at, updated_at)
         VALUES ($1, $2, 'main', 'Main', 'completed', $3, $3)`,
        mainAgentId,
        sessionId,
        NOW
      );
      await db.run(
        `INSERT OR IGNORE INTO events
           (id, session_id, agent_id, event_type, tool_name, data, created_at)
         VALUES ($1, $2, $3, 'UserPromptSubmit', NULL, $4, $5)`,
        `${sessionId}-evt-1`,
        sessionId,
        mainAgentId,
        JSON.stringify({ prompt: "/review the PR" }),
        NOW
      );

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const commandUsage = await queryUsage(db, sessionId, "command");
      const skillUsage = await queryUsage(db, sessionId, "skill");
      assert.equal(commandUsage.length, 1, "one command usage row");
      assert.equal(commandUsage[0]?.component_key, "/review");
      assert.equal(
        skillUsage.length,
        0,
        "NO skill usage row — the /review invocation is a command, not a skill (no double-count on first import)"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("definitionless subagent spawn produces invocation-backed usage without configured inventory", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-sub-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-subagent";
      const mainAgentId = `${sessionId}:main`;
      await db.run(
        `INSERT OR IGNORE INTO sessions (id, status, harness, started_at, updated_at, billing_mode)
         VALUES ($1, 'completed', 'claude', $2, $2, 'metered_api')`,
        sessionId,
        NOW
      );
      await db.run(
        `INSERT OR IGNORE INTO agents (id, session_id, type, name, status, started_at, updated_at)
         VALUES ($1, $2, 'main', 'Main', 'completed', $3, $3)`,
        mainAgentId,
        sessionId,
        NOW
      );
      const subId = `${sessionId}:sub-1`;
      await db.run(
        `INSERT OR IGNORE INTO agents (id, session_id, type, subagent_type, name, status, started_at, updated_at)
         VALUES ($1, $2, 'subagent', 'code-review-agent', 'Sub1', 'completed', $3, $3)`,
        subId,
        sessionId,
        NOW
      );

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const usage = await queryUsage(db, sessionId, "subagent");
      assert.equal(usage.length, 1, "one subagent usage row");
      assert.equal(usage[0]?.component_kind, "subagent");
      assert.equal(usage[0]?.component_key, "code-review-agent");
      assert.equal(usage[0]?.invocations, 1);
      assert.equal(
        usage[0]?.agent_component_id,
        null,
        "runtime-only subagent usage stays unlinked until genuine inventory arrives"
      );

      const comp = await queryComponent(db, "subagent", "code-review-agent");
      assert.equal(
        comp.length,
        0,
        "definitionless runtime subagents must not mint configured inventory"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("hook and config kinds produce zero usage rows (no invocation signal — correct)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-hook-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-hook-config";
      await db.importer.importSession(
        makeSession({
          sessionId,
          startedAt: NOW,
          endedAt: "2026-06-20T12:05:00.000Z",
          cwd: "/project",
          model: "claude-sonnet-4-5",
        }),
        "claude"
      );

      const hookUsage = await queryUsage(db, sessionId, "hook");
      const configUsage = await queryUsage(db, sessionId, "config");
      assert.equal(hookUsage.length, 0, "zero hook usage rows");
      assert.equal(configUsage.length, 0, "zero config usage rows");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("re-import is idempotent: row counts stay stable on the second import", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-idem-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-idempotent";
      const mainAgentId = `${sessionId}:main`;
      await insertSessionWithEvents(db, sessionId, "claude", [
        {
          id: `${sessionId}-evt-1`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "Bash",
          data: { tool_name: "Bash" },
          createdAt: NOW,
        },
      ]);

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      const rollup = () =>
        db.prisma.write((client) =>
          client.$transaction((tx) =>
            upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
          )
        );

      await rollup();
      const usageAfterFirst = await countUsage(db, sessionId);
      const compAfterFirst = await db.prisma.client.$queryRawUnsafe<
        [{ n: number }]
      >(
        "SELECT COUNT(*) AS n FROM agent_components WHERE component_key = 'Bash'"
      );

      await rollup();
      const usageAfterSecond = await countUsage(db, sessionId);
      const compAfterSecond = await db.prisma.client.$queryRawUnsafe<
        [{ n: number }]
      >(
        "SELECT COUNT(*) AS n FROM agent_components WHERE component_key = 'Bash'"
      );

      assert.equal(
        usageAfterFirst,
        usageAfterSecond,
        "usage row count stable after re-rollup"
      );
      assert.equal(
        Number(compAfterFirst[0]?.n),
        Number(compAfterSecond[0]?.n),
        "existence row count stable after re-rollup"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("agentComponentId is set on usage row when a matching agent_components row exists", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-fkid-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-fk-id";
      const mainAgentId = `${sessionId}:main`;
      await insertSessionWithEvents(db, sessionId, "claude", [
        {
          id: `${sessionId}-evt-1`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "Write",
          data: { tool_name: "Write" },
          createdAt: NOW,
        },
      ]);

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const [comp] = await queryComponent(db, "tool", "Write");
      assert.ok(comp, "existence row exists for tool/Write");
      assert.ok(comp.id, "existence row has an id");

      const usage = await queryUsage(db, sessionId, "tool");
      const writeRow = usage.find((r) => r.component_key === "Write");
      assert.ok(writeRow, "usage row exists for Write");
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );
      const usageAfterSecond = await queryUsage(db, sessionId, "tool");
      const writeRowAfterSecond = usageAfterSecond.find(
        (r) => r.component_key === "Write"
      );
      assert.ok(
        writeRowAfterSecond,
        "usage row still present after second rollup"
      );
      assert.equal(
        writeRowAfterSecond.agent_component_id,
        comp.id,
        "agent_component_id resolves to the existence row id on the second pass"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the two representations are independent: existence rows survive even without usage rows", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-indep-"));
    const db = await openDb(dir);
    try {
      await db.run(
        `INSERT OR IGNORE INTO agent_components
           (id, component_kind, external_id, component_key, first_seen_at, last_seen_at)
         VALUES ('test-id-indep', 'hook', 'myHook', 'myHook', $1, $1)`,
        NOW
      );

      const comp = await queryComponent(db, "hook", "myHook");
      assert.equal(comp.length, 1, "existence row present without usage");

      const rows = await db.prisma.client.$queryRawUnsafe<[{ n: number }]>(
        "SELECT COUNT(*) AS n FROM agent_component_session_usage WHERE component_kind = 'hook' AND component_key = 'myHook'"
      );
      assert.equal(Number(rows[0]?.n), 0, "no usage rows for the hook");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("unresolved-source component invocation is recorded and surfaced, not dropped (FEA-3121)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-unresolved-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-unresolved-source";
      const mainAgentId = `${sessionId}:main`;
      await insertSessionWithEvents(db, sessionId, "claude", [
        {
          id: `${sessionId}-evt-1`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "mcp__unresolved_server__call",
          data: {
            tool_name: "mcp__unresolved_server__call",
            mcpServer: "unresolved_server",
          },
          createdAt: NOW,
        },
        {
          id: `${sessionId}-evt-2`,
          agentId: mainAgentId,
          eventType: "PostToolUse",
          toolName: "mcp__unresolved_server__call",
          data: {
            tool_name: "mcp__unresolved_server__call",
            mcpServer: "unresolved_server",
          },
          createdAt: NOW,
        },
      ]);

      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
        )
      );

      const usage = await queryUsage(db, sessionId, "mcp");
      assert.equal(
        usage.length,
        1,
        "unresolved-source mcp invocation is recorded, not dropped"
      );
      assert.equal(usage[0]?.component_key, "unresolved_server");
      assert.equal(usage[0]?.invocations, 2, "both invocations are counted");
      assert.ok(
        usage[0]?.agent_component_id,
        "unresolved invocation links to its discovered component on first import"
      );

      const comp = await queryComponent(db, "mcp", "unresolved_server");
      assert.equal(comp.length, 1, "discovered component is surfaced");
      const src = await db.prisma.client.$queryRawUnsafe<
        Array<{
          source_url: string | null;
          pack_id: string | null;
          install_path: string | null;
        }>
      >(
        `SELECT source_url, pack_id, install_path
         FROM agent_components
         WHERE component_kind = 'mcp' AND component_key = 'unresolved_server'`
      );
      assert.equal(src[0]?.source_url, null, "no source url — unresolved");
      assert.equal(src[0]?.pack_id, null, "no pack — unresolved");
      assert.equal(src[0]?.install_path, null, "no install path — unresolved");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("FEA-2718: component usage vs omitEventData decoupling", () => {
  const syncCache = () => ({
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  });

  async function seedSessionWithUsage(
    db: Db,
    sessionId: string
  ): Promise<void> {
    await insertSessionWithEvents(db, sessionId, "claude", [
      {
        id: `${sessionId}-evt-1`,
        agentId: `${sessionId}:main`,
        eventType: "PostToolUse",
        toolName: "Read",
        data: { tool_name: "Read" },
        createdAt: NOW,
      },
    ]);
    const { upsertSessionAnalyticsRollup } = await import(
      "../src/main/database/session-analytics-rollup.js"
    );
    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
      )
    );
  }

  test("keeps component usage on the slim cloud-sync hydration (omitEventData + includeComponentUsage)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-fea2718-keep-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-fea2718-keep";
      await seedSessionWithUsage(db, sessionId);

      const [synced] = await db.syncSource.loadSyncedSessions(
        [sessionId],
        syncCache(),
        { omitEventData: true, includeComponentUsage: true }
      );

      assert.ok(
        synced?.components?.some(
          (c) => c.componentKind === "tool" && c.componentKey === "Read"
        ),
        "component usage is present even though event data was omitted"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("omits component usage on the full-corpus list hydration (omitEventData only)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-fea2718-omit-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-fea2718-omit";
      await seedSessionWithUsage(db, sessionId);

      assert.equal(
        (await queryUsage(db, sessionId, "tool")).length,
        1,
        "tool usage row materialized"
      );

      const [synced] = await db.syncSource.loadSyncedSessions(
        [sessionId],
        syncCache(),
        { omitEventData: true }
      );

      assert.ok(
        !synced?.components || synced.components.length === 0,
        "component usage omitted when includeComponentUsage is not requested"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("FEA-3294: invocation-backed aggregate version attribution", () => {
  test("an unresolved historical invocation stays unversioned when the current component changes", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wc-vhash-no-guess-"));
    const db = await openDb(dir);
    try {
      const sessionId = "sess-vhash-no-guess";
      await insertSessionWithEvents(db, sessionId, "claude", [
        {
          id: `${sessionId}-evt-1`,
          agentId: `${sessionId}:main`,
          eventType: "PostToolUse",
          toolName: "Read",
          data: { tool_name: "Read" },
          createdAt: NOW,
        },
      ]);
      const { upsertSessionAnalyticsRollup } = await import(
        "../src/main/database/session-analytics-rollup.js"
      );
      const rollup = () =>
        db.prisma.write((client) =>
          client.$transaction((tx) =>
            upsertSessionAnalyticsRollup(tx, sessionId, NOW, ROLLUP_OPTS)
          )
        );
      const versionHash = async (): Promise<string | null> => {
        const rows = await db.prisma.client.$queryRawUnsafe<
          { component_version_hash: string | null }[]
        >(
          `SELECT component_version_hash
             FROM agent_component_session_usage
            WHERE session_id = $1 AND component_kind = 'tool'
              AND component_key = 'Read'`,
          sessionId
        );
        return rows[0]?.component_version_hash ?? null;
      };

      await rollup();
      assert.equal(await versionHash(), null);
      await db.run(
        `UPDATE agent_components SET content_hash = 'current-hash-v1'
          WHERE component_kind = 'tool' AND component_key = 'Read'`
      );
      await rollup();
      assert.equal(
        await versionHash(),
        null,
        "current inventory content is not historical invocation evidence"
      );
      await db.run(
        `UPDATE agent_components SET content_hash = 'current-hash-v2'
          WHERE component_kind = 'tool' AND component_key = 'Read'`
      );
      await rollup();
      assert.equal(
        await versionHash(),
        null,
        "later current-file changes cannot reattribute history"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
