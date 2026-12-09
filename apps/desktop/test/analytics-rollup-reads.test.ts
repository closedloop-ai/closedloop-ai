import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { InsightsSection } from "@closedloop-ai/loops-api/insights";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import { afterAll, test } from "vitest";
import { createSqliteDashboardQueries } from "../src/main/database/dashboard-queries.js";
import { computeLocalInsights } from "../src/main/database/local-insights.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { getSharedAgentSessionAnalytics } from "../src/main/session/shared-agent-sessions-api.js";
import { initGitRepoWithOrigin } from "./attribution-test-helpers.js";
import { staleRebuildFromStoredRows } from "./helpers/stored-rebuild.js";
import { openInsightsDb } from "./local-insights-test-helpers.js";
import { makeSession } from "./normalized-session-test-utils.js";

const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = "America/Chicago";
afterAll(() => {
  if (ORIGINAL_TZ === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
  } else {
    process.env.TZ = ORIGINAL_TZ;
  }
});

const STARTED_AT = "2026-06-20T15:00:00.000Z";
const NOW = new Date("2026-06-21T12:00:00.000Z");
const DAY = "2026-06-20";

test("ISS-5493 TZ canary: process is pinned to America/Chicago", () => {
  assert.equal(new Date(STARTED_AT).getTimezoneOffset(), 300);
});

test("ISS-5493: the Insights tools KPI, toolUsage and toolRunsOverTime all drop an empty tool_name, so they report one consistent total", async () => {
  const { dir, db, prisma } = await openInsightsDb("iss5493-insights-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at) VALUES ($1, 'inactive', $2)",
      ["s1", STARTED_AT]
    );
    const events: [string, string, string | null][] = [
      ["ev1", "PostToolUse", "Bash"],
      ["ev2", "PostToolUse", "Edit"],
      ["ev3", "PostToolUse", ""],
      ["ev4", "SessionEnd", null],
    ];
    for (const [id, type, tool] of events) {
      await db.query(
        `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, "s1", type, tool, STARTED_AT]
      );
    }

    const agents = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      "90",
      NOW
    );

    const toolUsage = agents.charts.toolUsage ?? [];
    const trendTotal = (agents.charts.toolRunsOverTime?.points ?? []).reduce(
      (sum, point) => sum + (point.values["tool-runs"] ?? 0),
      0
    );
    const usageTotal = toolUsage.reduce((sum, slice) => sum + slice.value, 0);
    const kpi = agents.kpis.find((k) => k.key === "tool-runs")?.value;

    assert.equal(kpi, 2, "the Tool runs KPI excludes the empty-named event");
    assert.equal(usageTotal, 2, "toolUsage excludes the empty-named event");
    assert.equal(trendTotal, 2, "the trend excludes the empty-named event");
    assert.equal(kpi, trendTotal);
    assert.equal(kpi, usageTotal);
    assert.deepEqual(toolUsage.map((slice) => slice.key).sort(), [
      "Bash",
      "Edit",
    ]);

    const point = agents.charts.toolRunsOverTime?.points.find(
      (p) => p.date === DAY
    );
    assert.equal(point?.values["tool-runs"], 2);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5493: byTool drops an empty-string tool_name on the SQL path exactly as the hydrate buildAnalytics fold does", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5493-analytics-"));
  const repoDir = path.join(dir, "wt");
  await mkdir(repoDir, { recursive: true });
  initGitRepoWithOrigin(repoDir, "acme/repo-iss5493");
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW.toISOString(),
  });
  try {
    await db.run(
      `INSERT INTO sessions
         (id, name, status, cwd, started_at, updated_at, harness, billing_mode, data_revision)
       VALUES ($1, $1, 'inactive', $2, $3, $3, 'claude', 'metered_api', 1)`,
      "s1",
      repoDir,
      STARTED_AT
    );
    const events: [string, string, string | null][] = [
      ["ev1", "PostToolUse", "Bash"],
      ["ev2", "tool_error", "Bash"],
      ["ev3", "command_failed", ""],
    ];
    for (const [id, type, tool] of events) {
      await db.run(
        `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
         VALUES ($1, $2, $3, $4, $5)`,
        id,
        "s1",
        type,
        tool,
        STARTED_AT
      );
    }

    const sql = await getSharedAgentSessionAnalytics(db.syncSource, {});
    const hydrate = await getSharedAgentSessionAnalytics(db.syncSource, {
      ids: ["s1"],
    });

    assert.deepEqual(sql.byTool, [
      { toolName: "Bash", invocationCount: 2, errorCount: 1, sessionCount: 1 },
    ]);
    assert.deepEqual(
      sql.byTool,
      hydrate.byTool,
      "the SQL aggregate must match the hydrate fold — the FEA-2038 parity contract"
    );
    assert.equal(
      sql.byRepository.find((r) => r.repositoryFullName === "acme/repo-iss5493")
        ?.errorCount,
      2,
      "both error events count toward the repository total, tool-named or not"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5493: the two dashboard reads seeded with an empty tool_name drop it from every result", async () => {
  const { dir, db, prisma } = await openInsightsDb("iss5493-dashboard-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at) VALUES ($1, 'inactive', $2)",
      ["s1", STARTED_AT]
    );
    const events: [string, string, string, string][] = [
      ["ev1", "PreToolUse", "Bash", STARTED_AT],
      ["ev2", "PreToolUse", "", "2026-06-20T15:00:01.000Z"],
      ["ev3", "PreToolUse", "Edit", "2026-06-20T15:00:02.000Z"],
      ["ev4", "PostToolUse", "Read", "2026-06-20T15:00:03.000Z"],
      ["ev5", "PostToolUse", "", "2026-06-20T15:00:04.000Z"],
    ];
    for (const [id, eventType, tool, at] of events) {
      await db.query(
        `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, "s1", eventType, tool, at]
      );
    }

    const dashboard = createSqliteDashboardQueries(prisma);
    const analytics = await dashboard.getAnalytics(NOW);
    const tools = await dashboard.getTools();

    assert.deepEqual(sortedToolCounts(analytics.toolUsage), [
      { toolName: "Bash", count: 1 },
      { toolName: "Edit", count: 1 },
      { toolName: "Read", count: 1 },
    ]);
    assert.deepEqual(
      tools.map((tool) => ({
        toolName: tool.toolName,
        invocationCount: tool.invocationCount,
        sessionCount: tool.sessionCount,
      })),
      [
        { toolName: "Bash", invocationCount: 1, sessionCount: 1 },
        { toolName: "Edit", invocationCount: 1, sessionCount: 1 },
        { toolName: "Read", invocationCount: 1, sessionCount: 1 },
      ]
    );
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5493: the stored-row invocation rebuild drops an empty tool_name instead of materializing a nameless Tool component", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5493-invocations-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW.toISOString(),
  });
  try {
    const sessionId = "session-empty-tool";
    await db.importer.importSession(
      makeSession({
        sessionId,
        startedAt: STARTED_AT,
        endedAt: "2026-06-20T15:05:00.000Z",
        toolUses: [{ id: "toolu_bash", name: "Bash", timestamp: STARTED_AT }],
      }),
      "claude"
    );
    await db.run(
      `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      "ev-empty",
      sessionId,
      "PreToolUse",
      "",
      "2026-06-20T15:00:01.000Z"
    );

    const rebuilt = await staleRebuildFromStoredRows(db, sessionId);

    assert.equal(rebuilt.rebuilt, true);
    assert.deepEqual(await toolInvocationKeys(db, sessionId), ["Bash"]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

function sortedToolCounts(
  rows: { toolName: string; count: number }[]
): { toolName: string; count: number }[] {
  return [...rows]
    .map((row) => ({ toolName: row.toolName, count: row.count }))
    .sort((a, b) => a.toolName.localeCompare(b.toolName));
}

function toolInvocationKeys(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  sessionId: string
): Promise<string[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ component_key: string }[]>(
      `SELECT component_key FROM agent_component_invocations
        WHERE session_id = $1 AND component_kind = $2
        ORDER BY component_key`,
      sessionId,
      AgentComponentInvocationKind.Tool
    )
    .then((rows) => rows.map((row) => row.component_key));
}
