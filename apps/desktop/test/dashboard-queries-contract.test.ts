import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { createSqliteDashboardQueries } from "../src/main/database/dashboard-queries.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  emptyExpectedByModelRows,
  projectTokenAnalyticsByModelRows,
  tokenAnalyticsByModelRow,
} from "./fixtures/analytics-golden.js";

process.env.TZ = "America/Chicago";

const NOW = "2026-06-22T00:00:00.000Z";
const T1 = "2026-06-20T10:00:00.000Z";
const T2 = "2026-06-20T11:00:00.000Z";
const T3 = "2026-06-20T12:00:00.000Z";

test("FEA-1791: dashboard queries run on the single Prisma client against real libSQL", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-queries-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness, metadata)
       VALUES ($1, $2, $3, $4, $4, $5, $6)`,
      "s1",
      "Session one",
      "inactive",
      T1,
      "claude",
      JSON.stringify({
        plans: [
          {
            content: "## Ship it\n\n- step",
            source: "claude",
            timestamp: T1,
          },
        ],
      })
    );
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $4, $5)`,
      "s2",
      "Session two",
      "inactive",
      T2,
      "codex"
    );
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $4, $5)`,
      "s3",
      "Session three",
      "running",
      T3,
      "claude"
    );

    for (const [id, sessionId, status, type] of [
      ["a1", "s1", "completed", "general"],
      ["a2", "s1", "running", null],
      ["a3", "s2", "completed", "general"],
    ]) {
      await db.run(
        "INSERT INTO agents (id, session_id, status, type) VALUES ($1, $2, $3, $4)",
        id,
        sessionId,
        status,
        type
      );
    }

    const events: [string, string, string, string | null, string | null][] = [
      ["e1", "s1", "PreToolUse", "Bash", null],
      ["e2", "s1", "PreToolUse", "Read", null],
      ["e3", "s2", "Stop", null, null],
      [
        "e4",
        "s1",
        "PreToolUse",
        "Skill",
        JSON.stringify({ skillName: "core/foo" }),
      ],
      [
        "e5",
        "ghost",
        "PreToolUse",
        "Skill",
        JSON.stringify({ skillName: "ghost/bar" }),
      ],
    ];
    for (const [id, sessionId, eventType, toolName, data] of events) {
      await db.run(
        `INSERT INTO events (id, session_id, event_type, tool_name, data, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        id,
        sessionId,
        eventType,
        toolName,
        data,
        T2
      );
    }

    await db.run(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
       VALUES ($1, $2, 300, 100, 3.5)`,
      "s1",
      "claude-sonnet-4-5"
    );
    await db.run(
      `INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_estimated)
       VALUES ($1, $2, $3, 300, 100, 0, 0, 3.5)`,
      "s1",
      "claude-sonnet-4-5",
      T1
    );

    const summary = await db.getSummary();
    assert.equal(summary.totalSessions, 3);
    assert.equal(summary.activeSessions, 1);
    assert.equal(summary.totalAgents, 3);
    assert.equal(summary.totalEvents, 5);
    assert.equal(summary.eventTypeCount, 2);
    assert.equal(summary.totalTokens, 400);
    assert.equal(typeof summary.totalTokens, "number");
    assert.deepEqual(
      summary.recentSessions.map((s) => s.id),
      ["s3", "s2", "s1"]
    );

    const analytics = await db.dashboard.getAnalytics(new Date(NOW));
    assert.deepEqual(
      analytics.eventsByType.map((r) => [r.eventType, r.count]),
      [
        ["PreToolUse", 4],
        ["Stop", 1],
      ]
    );
    assert.equal(typeof analytics.eventsByType[0]?.count, "number");
    assert.deepEqual(
      analytics.agentsByType.map((r) => [r.type, r.count]),
      [
        ["general", 2],
        ["unknown", 1],
      ]
    );
    const sessionStatus = new Map(
      analytics.sessionsByStatus.map((r) => [r.status, r.count])
    );
    assert.equal(sessionStatus.get("inactive"), 2);
    assert.equal(sessionStatus.get("running"), 1);
    const agentStatus = new Map(
      analytics.agentsByStatus.map((r) => [r.status, r.count])
    );
    assert.equal(agentStatus.get("completed"), 2);
    assert.equal(agentStatus.get("running"), 1);
    assert.equal(analytics.totalSessions, 3);
    assert.equal(analytics.totalAgents, 3);
    assert.equal(analytics.totalEvents, 5);
    assert.equal(analytics.tokens.totalInputTokens, 300);
    assert.equal(typeof analytics.tokens.totalInputTokens, "number");
    assert.deepEqual(
      projectTokenAnalyticsByModelRows(analytics.tokens.byModel),
      [
        tokenAnalyticsByModelRow({
          model: "claude-sonnet-4-5",
          inputTokens: 300,
          outputTokens: 100,
          sessions: 1,
          estimatedCostUsd: 3.5,
        }),
      ]
    );

    const skills = await db.dashboard.getSkills();
    const skillByName = new Map(skills.map((s) => [s.name, s.harness]));
    assert.equal(skillByName.get("core/foo"), "claude");
    assert.equal(skillByName.get("ghost/bar"), "unknown");

    const tools = await db.dashboard.getTools();
    const skillTool = tools.find((t) => t.toolName === "Skill");
    assert.equal(skillTool?.invocationCount, 2);
    assert.equal(skillTool?.sessionCount, 2);
    assert.equal(typeof skillTool?.invocationCount, "number");

    const workflow = await db.dashboard.getWorkflowData();
    assert.equal(workflow.stats.totalSubagents, 0);
    assert.equal(workflow.orchestration.mainCount, 3);

    const plans = await db.dashboard.getPlans();
    assert.equal(plans.length, 1);
    assert.equal(plans[0]?.sessionId, "s1");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("getPlans/getSkills SQL extraction degrades malformed persisted JSON like the JS parse did", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-json-edges-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness, metadata)
       VALUES ($1, $1, 'inactive', $2, $2, 'claude', $3)`,
      "s-bad-json",
      T1,
      "{not json"
    );
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness, metadata)
       VALUES ($1, $1, 'inactive', $2, $2, 'claude', $3)`,
      "s-plans-object",
      T2,
      JSON.stringify({ plans: { content: "not a list" } })
    );
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness, metadata)
       VALUES ($1, $1, 'inactive', $2, $2, 'claude', $3)`,
      "s-plans-string-array",
      T2,
      JSON.stringify({ plans: '[{"content":"fabricated plan"}]' })
    );
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness, metadata)
       VALUES ($1, $1, 'inactive', $2, $2, 'claude', $3)`,
      "s-mixed",
      T3,
      JSON.stringify({
        plans: [42, { content: 123 }, { content: "  Real plan  ", source: 7 }],
      })
    );
    const plans = await db.dashboard.getPlans();
    assert.equal(plans.length, 1);
    assert.equal(plans[0]?.id, "s-mixed:plan:2");
    assert.equal(plans[0]?.content, "Real plan");
    assert.equal(plans[0]?.source, null);
    assert.equal(plans[0]?.timestamp, T3);

    await db.run(
      `INSERT INTO events (id, session_id, event_type, tool_name, data, summary, created_at)
       VALUES ($1, $2, 'PreToolUse', 'Skill', $3, $4, $5)`,
      "e-bad-json",
      "s-bad-json",
      "{not json",
      "fallback/one",
      T1
    );
    await db.run(
      `INSERT INTO events (id, session_id, event_type, tool_name, data, summary, created_at)
       VALUES ($1, $2, 'PreToolUse', 'Skill', $3, $4, $5)`,
      "e-object-name",
      "s-mixed",
      JSON.stringify({ skillName: { nested: true } }),
      "fallback/two",
      T2
    );
    const skills = await db.dashboard.getSkills();
    assert.deepEqual(skills.map((s) => s.name).sort(), [
      "fallback/one",
      "fallback/two",
    ]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("orchestration dashboard success rate excludes running agents and agrees headline vs per-type", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-successrate-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      "s1",
      "s1",
      "running",
      T1,
      T2,
      "claude"
    );
    for (const [id, status] of [
      ["w1", "completed"],
      ["w2", "completed"],
      ["w3", "error"],
      ["w4", "running"],
    ]) {
      await db.run(
        `INSERT INTO agents (id, session_id, status, type, subagent_type)
         VALUES ($1, $2, $3, 'subagent', 'worker')`,
        id,
        "s1",
        status
      );
    }

    const workflow = await db.dashboard.getWorkflowData();
    const worker = workflow.effectiveness.find(
      (e) => e.subagentType === "worker"
    );
    assert.ok(worker, "expected a 'worker' effectiveness row");
    assert.ok(
      Math.abs(worker.successRate - (2 / 3) * 100) < 1e-9,
      `per-type rate should be 66.6…%, got ${worker.successRate}`
    );
    assert.equal(workflow.stats.successRate, worker.successRate);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4857: headline success rate is all-agent, the per-type breakdown is subagent-only", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-successscope-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      "s1",
      "s1",
      "running",
      T1,
      T2,
      "claude"
    );
    await db.run(
      `INSERT INTO agents (id, session_id, status, type)
       VALUES ($1, $2, 'completed', 'main')`,
      "root",
      "s1"
    );
    await db.run(
      `INSERT INTO agents (id, session_id, parent_agent_id, status, subagent_type)
       VALUES ($1, $2, $3, 'error', 'worker')`,
      "w1",
      "s1",
      "root"
    );

    const workflow = await db.dashboard.getWorkflowData();
    const worker = workflow.effectiveness.find(
      (e) => e.subagentType === "worker"
    );
    assert.ok(worker, "expected a 'worker' effectiveness row");
    assert.equal(workflow.stats.totalSubagents, 1);
    assert.equal(worker.total, 1);
    assert.equal(worker.successRate, 0);
    assert.equal(workflow.stats.totalAgents, 2);
    assert.equal(workflow.stats.successRate, 50);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2345: getTokenAnalytics sources all facets from token_events over a 30-calendar-day window", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "token-analytics-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const REF = "2026-06-22T00:00:00.000Z";
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => REF,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $4, $5)`,
      "s1",
      "Session one",
      "inactive",
      "2026-06-20T10:00:00.000Z",
      "claude"
    );

    await db.run(
      `INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_estimated)
       VALUES ($1, $2, $3, 1000, 500, 200, 50, 1.25)`,
      "s1",
      "claude-sonnet-4-5",
      "2026-06-20T10:00:00.000Z"
    );
    await db.run(
      `INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_estimated)
       VALUES ($1, $2, $3, 2000, 1000, 300, 100, 2.50)`,
      "s1",
      "claude-sonnet-4-5",
      "2026-06-21T14:00:00.000Z"
    );
    await db.run(
      `INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_estimated)
       VALUES ($1, $2, $3, 9999, 9999, 9999, 9999, 99.99)`,
      "s1",
      "claude-sonnet-4-5",
      "2026-05-01T10:00:00.000Z"
    );

    const ta = await db.dashboard.getTokenAnalytics(new Date(REF));

    const byDayInputSum = ta.byDay.reduce((s, d) => s + d.inputTokens, 0);
    const byDayOutputSum = ta.byDay.reduce((s, d) => s + d.outputTokens, 0);
    assert.equal(byDayInputSum, ta.totalInputTokens);
    assert.equal(byDayOutputSum, ta.totalOutputTokens);

    assert.equal(ta.totalInputTokens, 3000);
    assert.equal(ta.totalOutputTokens, 1500);
    assert.equal(ta.totalCacheReadTokens, 500);
    assert.equal(ta.totalCacheWriteTokens, 150);
    assert.equal(ta.windowDays, 30);

    assert.equal(ta.byDay.length, 2);
    assert.equal(ta.byDay[0]?.day, "2026-06-20");
    assert.equal(ta.byDay[1]?.day, "2026-06-21");

    assert.deepEqual(projectTokenAnalyticsByModelRows(ta.byModel), [
      tokenAnalyticsByModelRow({
        model: "claude-sonnet-4-5",
        inputTokens: 3000,
        outputTokens: 1500,
        sessions: 1,
        estimatedCostUsd: 3.75,
      }),
    ]);

    const farFuture = new Date("2026-12-01T00:00:00.000Z");
    const taEmpty = await db.dashboard.getTokenAnalytics(farFuture);
    assert.equal(taEmpty.totalInputTokens, 0);
    assert.equal(taEmpty.totalOutputTokens, 0);
    assert.equal(taEmpty.byDay.length, 0);
    assert.deepEqual(
      projectTokenAnalyticsByModelRows(taEmpty.byModel),
      emptyExpectedByModelRows()
    );
    assert.equal(taEmpty.windowDays, 30);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3722: token/analytics window honors the caller's lookbackDays (7d / all-time)", async () => {
  const dir = await mkdtemp(
    path.join(os.tmpdir(), "token-analytics-lookback-")
  );
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const REF = "2026-06-22T00:00:00.000Z";
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => REF,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $4, $5)`,
      "s1",
      "Session one",
      "inactive",
      "2026-06-20T10:00:00.000Z",
      "claude"
    );
    await db.run(
      `INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_estimated)
       VALUES ($1, $2, $3, 1000, 500, 0, 0, 1.00)`,
      "s1",
      "claude-sonnet-4-5",
      "2026-06-20T10:00:00.000Z"
    );
    await db.run(
      `INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_estimated)
       VALUES ($1, $2, $3, 8000, 4000, 0, 0, 9.00)`,
      "s1",
      "claude-sonnet-4-5",
      "2026-05-01T10:00:00.000Z"
    );

    const ta7 = await db.dashboard.getTokenAnalytics(new Date(REF), 7);
    assert.equal(ta7.windowDays, 7);
    assert.equal(ta7.totalInputTokens, 1000);
    assert.equal(ta7.totalOutputTokens, 500);

    const taDefault = await db.dashboard.getTokenAnalytics(new Date(REF));
    assert.equal(taDefault.windowDays, 30);
    assert.equal(taDefault.totalInputTokens, 1000);

    const taAll = await db.dashboard.getTokenAnalytics(new Date(REF), null);
    assert.equal(taAll.windowDays, 0);
    assert.equal(taAll.totalInputTokens, 9000);
    assert.equal(taAll.totalOutputTokens, 4500);

    const analyticsAll = await db.dashboard.getAnalytics(new Date(REF), null);
    assert.equal(analyticsAll.tokens.windowDays, 0);
    assert.equal(analyticsAll.tokens.totalInputTokens, 9000);
    const analytics7 = await db.dashboard.getAnalytics(new Date(REF), 7);
    assert.equal(analytics7.tokens.windowDays, 7);
    assert.equal(analytics7.tokens.totalInputTokens, 1000);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2430: token analytics bucket and window by LOCAL calendar days (cross-midnight + both edges)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "token-analytics-tz-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const REF = "2026-06-22T00:00:00.000Z";
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => REF,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $4, $5)`,
      "s-tz",
      "TZ session",
      "inactive",
      "2026-06-20T10:00:00.000Z",
      "claude"
    );
    const seeds: [string, number][] = [
      ["2026-06-21T03:00:00.000Z", 100],
      ["2026-05-23T12:00:00.000Z", 40],
      ["2026-06-22T05:30:00.000Z", 7777],
    ];
    for (const [ts, input] of seeds) {
      await db.run(
        `INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_estimated)
         VALUES ($1, $2, $3, $4, 0, 0, 0, 0)`,
        "s-tz",
        "claude-sonnet-4-5",
        ts,
        input
      );
    }
    await db.run(
      `INSERT INTO events (id, session_id, event_type, created_at)
       VALUES ($1, $2, $3, $4)`,
      "ev-tz",
      "s-tz",
      "PostToolUse",
      "2026-06-21T03:00:00.000Z"
    );

    const ta = await db.dashboard.getTokenAnalytics(new Date(REF));
    const days = new Map(ta.byDay.map((d) => [d.day, d.inputTokens]));
    assert.equal(days.get("2026-06-20"), 100);
    assert.equal(days.has("2026-06-21"), false);
    assert.equal(days.get("2026-05-23"), 40);
    assert.equal(days.has("2026-06-22"), false);
    assert.equal(ta.totalInputTokens, 140);

    const analytics = await db.dashboard.getAnalytics(new Date(REF));
    const daily = new Map(analytics.dailyEvents.map((d) => [d.date, d.count]));
    assert.equal(daily.get("2026-06-20"), 1);
    assert.equal(daily.has("2026-06-21"), false);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2345: runTokenParityCheck compares stores and excludes OTel rows", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "token-parity-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $4, $5)`,
      "s1",
      "S1",
      "inactive",
      T1,
      "claude"
    );
    await db.run(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
       VALUES ($1, $2, 300, 100, 50, 10)`,
      "s1",
      "claude-sonnet-4-5"
    );
    await db.run(
      `INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
       VALUES ($1, $2, $3, 300, 100, 50, 10)`,
      "s1",
      "claude-sonnet-4-5",
      T1
    );

    const agreeing = await db.runTokenParityCheck();
    assert.equal(agreeing.usageInput, agreeing.eventsInput);
    assert.equal(agreeing.divergentSessionCount, 0);

    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $4, $5)`,
      "s-div",
      "Divergent",
      "inactive",
      T2,
      "claude"
    );
    await db.run(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
       VALUES ($1, $2, 500, 200, 0, 0)`,
      "s-div",
      "claude-sonnet-4-5"
    );

    const divergent = await db.runTokenParityCheck();
    assert.ok(divergent.usageInput > divergent.eventsInput);
    assert.ok(divergent.divergentSessionCount > 0);

    await db.run(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, usage_source)
       VALUES ($1, $2, 9999, 9999, 0, 0, 'otel_log_payload')`,
      "s-otel",
      "claude-sonnet-4-5"
    );
    const afterOtel = await db.runTokenParityCheck();
    assert.equal(afterOtel.usageInput, divergent.usageInput);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4976: the invocation-telemetry integrity read counts impossible values", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "invocation-telemetry-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $4, $5)`,
      "s-inv",
      "Invocations",
      "inactive",
      T1,
      "claude"
    );

    const clean = await db.runInvocationTelemetryIntegrityCheck();
    assert.deepEqual(clean, {
      outOfRangeTokenRows: 0,
      outOfRangeCostRows: 0,
      nonSubagentUsageRows: 0,
      invalidLineRows: 0,
    });

    await insertInvocationRow(db, "bad-count", "subagent", {
      input_tokens: -1,
    });
    await insertInvocationRow(db, "bad-cost", "subagent", {
      estimated_cost: 100_000_000,
    });
    await insertInvocationRow(db, "wrong-kind", "tool", { input_tokens: 10 });
    await insertInvocationRow(db, "bad-line-fraction", "tool", {
      lines_added: 1.5,
      lines_removed: 0,
    });
    await insertInvocationRow(db, "bad-line-half", "tool", { lines_added: 7 });
    await insertInvocationRow(db, "bad-line-kind", "subagent", {
      lines_added: 3,
      lines_removed: 1,
    });

    const dirty = await db.runInvocationTelemetryIntegrityCheck();
    assert.equal(dirty.outOfRangeTokenRows, 1);
    assert.equal(dirty.outOfRangeCostRows, 1);
    assert.equal(dirty.nonSubagentUsageRows, 1);
    assert.equal(dirty.invalidLineRows, 3);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("getWorkflowData averages agent depth per session and folds the empty set to 0", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-avg-depth-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    const depthRowCounts: number[] = [];
    const spyReader = (
      reader: Parameters<Parameters<DesktopPrisma["read"]>[0]>[0]
    ) =>
      new Proxy(reader, {
        get(target, prop) {
          const value = Reflect.get(target, prop);
          if (prop !== "$queryRawUnsafe" || typeof value !== "function") {
            return value;
          }
          return async (sql: string, ...args: unknown[]) => {
            const rows: unknown[] = await value.call(target, sql, ...args);
            if (sql.includes("agent_depth")) {
              depthRowCounts.push(rows.length);
            }
            return rows;
          };
        },
      });
    const prisma: DesktopPrisma = {
      ...db.prisma,
      read: (fn) => db.prisma.read((reader) => fn(spyReader(reader))),
    };
    const dashboard = createSqliteDashboardQueries(prisma);

    const empty = await dashboard.getWorkflowData();
    assert.equal(empty.stats.avgDepth, 0);
    assert.deepEqual(depthRowCounts, [1]);

    for (const [id, name] of [
      ["s1", "Session one"],
      ["s2", "Session two"],
    ]) {
      await db.run(
        `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
         VALUES ($1, $2, $3, $4, $4, $5)`,
        id,
        name,
        "inactive",
        T1,
        "claude"
      );
    }
    for (const [id, sessionId, parentId] of [
      ["a1", "s1", null],
      ["a2", "s1", "a1"],
      ["a3", "s1", "a2"],
      ["a4", "s2", null],
      ["a5", "s2", "a4"],
    ]) {
      await db.run(
        `INSERT INTO agents (id, session_id, status, parent_agent_id)
         VALUES ($1, $2, $3, $4)`,
        id,
        sessionId,
        "completed",
        parentId
      );
    }

    const workflow = await dashboard.getWorkflowData();
    assert.equal(workflow.stats.avgDepth, 1.5);
    assert.deepEqual(depthRowCounts, [1, 1]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function insertInvocationRow(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  id: string,
  kind: string,
  telemetry: {
    input_tokens?: number;
    estimated_cost?: number;
    lines_added?: number;
    lines_removed?: number;
  }
): Promise<void> {
  await db.run(
    `INSERT INTO agent_component_invocations (
       id, session_id, external_invocation_id, component_kind, component_key,
       relationship, invoked_at, sequence, anchor_kind, anchor_value,
       attribution_status, evidence_class, input_tokens, estimated_cost,
       lines_added, lines_removed, created_at, updated_at
     )
     VALUES ($1, 's-inv', $2, $3, 'Read', 'direct', $4, 0, 'event', $5,
             'unresolved', 'none', $6, $7, $8, $9, $4, $4)`,
    id,
    `external-${id}`,
    kind,
    T1,
    JSON.stringify({ eventId: `event-${id}` }),
    telemetry.input_tokens ?? null,
    telemetry.estimated_cost ?? null,
    telemetry.lines_added ?? null,
    telemetry.lines_removed ?? null
  );
}
