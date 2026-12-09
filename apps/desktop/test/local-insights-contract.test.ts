import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  InsightsPeriod,
  InsightsSection,
} from "@closedloop-ai/loops-api/insights";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
} from "@repo/api/src/types/session-artifact-link";
import { test } from "vitest";
import { computeLocalInsights } from "../src/main/database/local-insights.js";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import { rebuildSessionTurnBuckets } from "../src/main/database/turn-buckets.js";
import { allocateRoundedUsdValues } from "../src/main/database/usd-allocation.js";
import { openInsightsDb } from "./local-insights-test-helpers.js";

process.env.TZ = "America/Chicago";

const NOW = new Date("2026-06-22T00:00:00.000Z");
const IN_WINDOW = "2026-06-20T10:00:00.000Z";
const CROSS_MIDNIGHT = "2026-06-21T03:00:00.000Z";

test("FEA-2430 TZ canary: process is pinned to America/Chicago", () => {
  assert.equal(new Date("2026-06-20T10:00:00.000Z").getTimezoneOffset(), 300);
  assert.equal(new Date("2026-01-15T10:00:00.000Z").getTimezoneOffset(), 360);
});

test("FEA-3241: displayed USD allocation conserves signed cents deterministically", () => {
  assert.deepEqual(allocateRoundedUsdValues({}), {});
  assert.deepEqual(allocateRoundedUsdValues({ alpha: 0, zeta: 0 }), {
    alpha: 0,
    zeta: 0,
  });

  const positiveTie = allocateRoundedUsdValues({ zeta: 0.006, alpha: 0.006 });
  const reversedPositiveTie = allocateRoundedUsdValues({
    alpha: 0.006,
    zeta: 0.006,
  });
  assert.deepEqual(positiveTie, { zeta: 0, alpha: 0.01 });
  assert.deepEqual(reversedPositiveTie, { alpha: 0.01, zeta: 0 });

  const negativeTie = allocateRoundedUsdValues({
    zeta: -0.006,
    alpha: -0.006,
  });
  assert.deepEqual(negativeTie, { zeta: 0, alpha: -0.01 });

  const mixed = allocateRoundedUsdValues({
    negativeAlpha: -0.006,
    negativeZeta: -0.006,
    positiveAlpha: 0.004,
    positiveZeta: 0.004,
  });
  assert.deepEqual(mixed, {
    negativeAlpha: 0,
    negativeZeta: 0,
    positiveAlpha: 0,
    positiveZeta: 0,
  });

  const halfCent = allocateRoundedUsdValues({ negativeHalf: -0.005 });
  assert.equal(halfCent.negativeHalf, 0);
  assert.equal(Object.is(halfCent.negativeHalf, -0), false);

  assert.deepEqual(
    allocateRoundedUsdValues({ zeta: 0.004, alpha: 0.004 }, 0.03),
    { zeta: 0.01, alpha: 0.02 }
  );
});

test("FEA-1791: local insights run on the single Prisma client against real libSQL", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-contract-");
  try {
    for (const [id, status] of [
      ["s1", "completed"],
      ["s2", "completed"],
      ["s3", "running"],
    ]) {
      await db.query(
        "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
        [id, status, IN_WINDOW, "2026-06-20T11:00:00.000Z"]
      );
      await db.query(
        `INSERT INTO session_analytics (session_id, started_at, is_human, est_cost)
         VALUES ($1, $2, $3, $4)`,
        [id, IN_WINDOW, id === "s1" ? 1 : 0, 2.5]
      );
    }
    for (const [id, sessionId, status, type] of [
      ["a1", "s1", "completed", "general"],
      ["a2", "s1", "running", "general"],
      ["a3", "s2", "completed", null],
    ]) {
      await db.query(
        "INSERT INTO agents (id, session_id, status, type) VALUES ($1, $2, $3, $4)",
        [id, sessionId, status, type]
      );
    }
    await db.query(
      `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      ["e1", "s1", "PreToolUse", "Bash", IN_WINDOW]
    );
    await db.query(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
       VALUES ($1, $2, 300, 100, 4.2)`,
      ["s1", "claude-sonnet-4-5"]
    );

    const agents = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      "90",
      NOW
    );
    const agentsByStatus = present(agents.charts.agentsByStatus);
    assert.deepEqual(
      agentsByStatus.map((b) => [b.key, b.value]),
      [
        ["completed", 2],
        ["running", 1],
      ]
    );
    assert.equal(typeof agentsByStatus[0]?.value, "number");
    assert.deepEqual(
      present(agents.charts.agentsByType).map((b) => [b.key, b.value]),
      [
        ["general", 2],
        ["unknown", 1],
      ]
    );
    const tokensKpi = agents.kpis.find((k) => k.key === "tokens");
    assert.equal(tokensKpi?.value, 400);
    assert.equal(typeof tokensKpi?.value, "number");
    assert.equal(agents.kpis.find((k) => k.key === "models")?.value, 1);
    assert.equal(agents.kpis.find((k) => k.key === "tool-runs")?.value, 1);
    assert.deepEqual(
      agents.charts.modelBreakdown.map((b) => [b.key, b.value]),
      [["claude-sonnet-4-5", 4.2]]
    );
    const spendDay = agents.charts.modelUsageOverTime.points.find(
      (point) => point.values["claude-sonnet-4-5"] !== undefined
    );
    assert.equal(spendDay?.values["claude-sonnet-4-5"], 4.2);

    const utilization = await computeLocalInsights(
      prisma,
      InsightsSection.Utilization,
      "90",
      NOW
    );
    assert.deepEqual(
      present(utilization.charts.sessionsByStatus).map((b) => [b.key, b.value]),
      [
        ["completed", 2],
        ["running", 1],
      ]
    );
    const sessionsKpi = utilization.kpis.find((k) => k.key === "sessions");
    assert.equal(sessionsKpi?.value, 3);
    assert.equal(typeof sessionsKpi?.value, "number");
    assert.equal(utilization.kpis.find((k) => k.key === "events")?.value, 1);

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );
    assert.equal(delivery.kpis.find((k) => k.key === "merged")?.value, null);
    const costKpi = delivery.kpis.find((k) => k.key === "cost");
    assert.equal(costKpi?.value, 4.2);
    assert.equal(typeof costKpi?.value, "number");
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3487: Agents token KPIs fold pre-compaction baseline_* like the cost KPI", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-compact-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["compact", "completed", IN_WINDOW, "2026-06-20T11:00:00.000Z"]
    );
    await db.query(
      `INSERT INTO token_usage
         (session_id, model, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens,
          baseline_input, baseline_output,
          baseline_cache_read, baseline_cache_write,
          cost_usd_estimated)
       VALUES ($1, $2, 100, 40, 10, 5, 1000, 400, 200, 100, 7.7)`,
      ["compact", "claude-sonnet-4-5"]
    );

    const agents = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      InsightsPeriod.Quarter,
      NOW
    );
    assert.equal(agents.kpis.find((k) => k.key === "tokens")?.value, 1540);
    assert.equal(
      agents.kpis.find((k) => k.key === "input-tokens")?.value,
      1100
    );
    assert.equal(
      agents.kpis.find((k) => k.key === "output-tokens")?.value,
      440
    );
    assert.equal(agents.kpis.find((k) => k.key === "cache-tokens")?.value, 315);
    assert.deepEqual(
      present(agents.charts.tokenDistribution).map((b) => [b.key, b.value]),
      [
        ["input", 1100],
        ["output", 440],
        ["cache-read", 210],
        ["cache-write", 105],
      ]
    );
    const tokenDay = present(agents.charts.modelTokensOverTime).points.find(
      (point) => point.values["claude-sonnet-4-5"] !== undefined
    );
    assert.equal(tokenDay?.values["claude-sonnet-4-5"], 1855);

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      InsightsPeriod.Quarter,
      NOW
    );
    assert.equal(delivery.kpis.find((k) => k.key === "cost")?.value, 7.7);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3241: model spend parts conserve to the once-rounded Delivery total", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-spend-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["spend", "completed", IN_WINDOW, "2026-06-20T11:00:00.000Z"]
    );
    for (const [model, cost] of [
      ["model-a", 0.006],
      ["model-b", 0.005],
      ["model-c", 0.004],
    ] as const) {
      await db.query(
        `INSERT INTO token_usage
           (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
         VALUES ($1, $2, 1, 1, $3)`,
        ["spend", model, cost]
      );
    }

    const agents = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      InsightsPeriod.Quarter,
      NOW
    );
    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      InsightsPeriod.Quarter,
      NOW
    );
    assert.deepEqual(
      agents.charts.modelBreakdown.map((bucket) => [bucket.key, bucket.value]),
      [
        ["model-a", 0.01],
        ["model-b", 0.01],
        ["model-c", 0],
      ]
    );

    const cost = delivery.kpis.find((kpi) => kpi.key === "cost")?.value;
    assert.equal(typeof cost, "number");
    const targetCents = Math.round(Number(cost) * 100);
    const breakdownCents = agents.charts.modelBreakdown.reduce(
      (sum, bucket) => sum + Math.round(bucket.value * 100),
      0
    );
    assert.equal(breakdownCents, targetCents);

    const spendDay = agents.charts.modelUsageOverTime.points.find(
      (point) => point.date === "2026-06-20"
    );
    assert.ok(spendDay);
    assert.deepEqual(spendDay.values, {
      "model-a": 0.01,
      "model-b": 0.01,
      "model-c": 0,
    });
    const dailyCents = Object.values(spendDay.values).reduce(
      (sum, value) => sum + Math.round(value * 100),
      0
    );
    assert.equal(dailyCents, targetCents);

    const signedDay = "2026-06-19T10:00:00.000Z";
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["signed-spend", "completed", signedDay, "2026-06-19T11:00:00.000Z"]
    );
    for (const model of ["signed-alpha", "signed-zeta"]) {
      await db.query(
        `INSERT INTO token_usage
           (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
         VALUES ($1, $2, 1, 1, -0.006)`,
        ["signed-spend", model]
      );
    }
    const signedAgents = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      InsightsPeriod.Quarter,
      NOW
    );
    const negativeSpendDay = signedAgents.charts.modelUsageOverTime.points.find(
      (point) => point.date === "2026-06-19"
    );
    assert.ok(negativeSpendDay);
    assert.equal(negativeSpendDay.values["signed-alpha"], -0.01);
    assert.equal(negativeSpendDay.values["signed-zeta"], 0);
    assert.equal(
      Object.values(negativeSpendDay.values).reduce<number>(
        (sum, value) => sum + Math.round(present(value) * 100),
        0
      ),
      -1
    );
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-10541: a straddling session prices into Delivery cost and out of the Agents model breakdown", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-straddle-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $5)",
      [
        "straddler",
        "completed",
        "2026-01-05T10:00:00.000Z",
        IN_WINDOW,
        IN_WINDOW,
      ]
    );
    await db.query(
      `INSERT INTO token_usage
         (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
       VALUES ($1, $2, 10, 10, $3)`,
      ["straddler", "model-a", 1.5]
    );

    const agents = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      InsightsPeriod.Quarter,
      NOW
    );
    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      InsightsPeriod.Quarter,
      NOW
    );

    assert.equal(delivery.kpis.find((kpi) => kpi.key === "cost")?.value, 1.5);
    assert.deepEqual(
      agents.charts.modelBreakdown.map((bucket) => [bucket.key, bucket.value]),
      []
    );
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3497: modelTokensOverTime sums input+output+cache per (day, model) and shares the spend series keys", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-tokens-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["tok", "completed", IN_WINDOW, "2026-06-20T11:00:00.000Z"]
    );
    await db.query(
      `INSERT INTO token_usage
         (session_id, model, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens, cost_usd_estimated)
       VALUES ($1, 'opus', 10, 20, 30, 40, 1.5),
              ($1, 'sonnet', 1, 2, 3, 4, 0.5)`,
      ["tok"]
    );

    const agents = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      InsightsPeriod.Quarter,
      NOW
    );

    const spendKeys = agents.charts.modelUsageOverTime.series.map((s) => s.key);
    const tokenKeys = agents.charts.modelTokensOverTime?.series.map(
      (s) => s.key
    );
    assert.deepEqual(tokenKeys, spendKeys);
    assert.deepEqual(spendKeys, ["opus", "sonnet"]);

    const tokenDay = agents.charts.modelTokensOverTime?.points.find(
      (point) => point.date === "2026-06-20"
    );
    assert.ok(tokenDay);
    assert.equal(tokenDay.values.opus, 100);
    assert.equal(tokenDay.values.sonnet, 10);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("activity heatmap buckets parsed turns by their own role — session flag and events corpus are ignored", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-turns-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, metadata, last_activity_at) VALUES ($1, $2, $3, $4, $5, $3)",
      [
        "h1",
        "completed",
        IN_WINDOW,
        "2026-06-20T11:00:00.000Z",
        JSON.stringify({
          messages: [
            { role: "human", timestamp: IN_WINDOW, text: "Build it." },
            { role: "assistant", timestamp: IN_WINDOW, text: "On it." },
            { role: "assistant", timestamp: IN_WINDOW, text: "Done." },
          ],
          tokenSeries: [
            { timestamp: IN_WINDOW, model: "m", input: 1, output: 1 },
            { timestamp: IN_WINDOW, model: "m", input: 1, output: 1 },
          ],
        }),
      ]
    );
    await db.query(
      `INSERT INTO session_analytics (session_id, started_at, is_human)
       VALUES ($1, $2, 1)`,
      ["h1", IN_WINDOW]
    );
    await db.query(
      "INSERT INTO agents (id, session_id, type, parent_agent_id) VALUES ($1, $2, $3, $4)",
      ["h1-main", "h1", "general", null]
    );
    for (let i = 0; i < 5; i++) {
      await db.query(
        `INSERT INTO events (id, session_id, agent_id, event_type, created_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [`ev-${i}`, "h1", "h1-main", "PostToolUse", IN_WINDOW]
      );
    }
    const CRON_DAY = "2026-06-19T12:00:00.000Z";
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, metadata, last_activity_at) VALUES ($1, $2, $3, $4, $5, $3)",
      [
        "cron1",
        "completed",
        CRON_DAY,
        "2026-06-19T12:10:00.000Z",
        JSON.stringify({
          entrypoint: "sdk-cli",
          messages: [
            { role: "human", timestamp: CRON_DAY, text: "Review PR #42." },
            {
              role: "assistant",
              timestamp: "2026-06-19T12:05:00.000Z",
              text: "Reviewed.",
            },
          ],
          tokenSeries: [
            { timestamp: CRON_DAY, model: "m", input: 1, output: 1 },
            {
              timestamp: "2026-06-19T12:05:00.000Z",
              model: "m",
              input: 1,
              output: 1,
            },
          ],
        }),
      ]
    );

    const CODEX_DAY = "2026-06-18T12:00:00.000Z";
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, metadata, last_activity_at) VALUES ($1, $2, $3, $4, $5, $3)",
      [
        "codex1",
        "completed",
        CODEX_DAY,
        "2026-06-18T12:10:00.000Z",
        JSON.stringify({
          entrypoint: "claude-codex-exec",
          messages: [
            { role: "human", timestamp: CODEX_DAY, text: "Review PR #7." },
            {
              role: "assistant",
              timestamp: "2026-06-18T12:04:00.000Z",
              text: "Reviewed.",
            },
          ],
          tokenSeries: [
            { timestamp: CODEX_DAY, model: "m", input: 1, output: 1 },
            {
              timestamp: "2026-06-18T12:04:00.000Z",
              model: "m",
              input: 1,
              output: 1,
            },
          ],
        }),
      ]
    );
    await prisma.write((client) =>
      client.$transaction((tx) =>
        rebuildSessionTurnBuckets(tx, ["h1", "cron1", "codex1"])
      )
    );

    const utilization = await computeLocalInsights(
      prisma,
      InsightsSection.Utilization,
      "90",
      NOW
    );
    const { cells } = present(utilization.charts.activityHeatmap);
    const humanTotal = cells.reduce((sum, cell) => sum + cell.human, 0);
    const agentTotal = cells.reduce((sum, cell) => sum + cell.agent, 0);
    assert.equal(humanTotal, 1);
    assert.equal(agentTotal, 6);
    for (const [day, label] of [
      ["2026-06-19", "sdk-cli"],
      ["2026-06-18", "codex exec"],
    ] as const) {
      const headlessCells = cells.filter((cell) => cell.day === day);
      assert.equal(
        headlessCells.reduce((sum, cell) => sum + cell.human, 0),
        0,
        `${label} kickoff must not paint a Human cell`
      );
      assert.equal(
        headlessCells.reduce((sum, cell) => sum + cell.agent, 0),
        2
      );
    }

    const agentsSection = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      "90",
      NOW
    );
    const autonomyTrend = present(agentsSection.charts.autonomyTrend);
    const autonomyPoint = autonomyTrend.points.find(
      (point) => point.date === "2026-06-20"
    );
    assert.ok(autonomyPoint, "expected an autonomy point for the seeded day");
    const autonomyValue = autonomyPoint.values.autonomy;
    assert.ok(
      typeof autonomyValue === "number" &&
        Math.abs(autonomyValue - 200 / 3) < 1e-6,
      `expected ~66.7% agent-driven autonomy, got ${autonomyValue}`
    );
    for (const day of ["2026-06-19", "2026-06-18"]) {
      assert.equal(
        autonomyTrend.points.find((point) => point.date === day)?.values
          .autonomy,
        100,
        `expected 100% agentic autonomy on ${day}`
      );
    }
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2346: Delivery Cost KPI reads token_usage, not session_analytics.est_cost (stale rollup + missing row)", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-cost-src-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["stale", "completed", IN_WINDOW, "2026-06-20T11:00:00.000Z"]
    );
    await db.query(
      `INSERT INTO session_analytics (session_id, started_at, is_human, est_cost)
       VALUES ($1, $2, 0, 100)`,
      ["stale", IN_WINDOW]
    );
    await db.query(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
       VALUES ($1, $2, 500, 200, 18.03)`,
      ["stale", "claude-opus-4-5"]
    );

    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["no-analytics", "completed", IN_WINDOW, "2026-06-20T12:00:00.000Z"]
    );
    await db.query(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
       VALUES ($1, $2, 100, 50, 3.50)`,
      ["no-analytics", "claude-sonnet-4-5"]
    );

    const PRIOR_WINDOW = "2026-01-15T10:00:00.000Z";
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["prior", "completed", PRIOR_WINDOW, "2026-01-15T11:00:00.000Z"]
    );
    await db.query(
      `INSERT INTO session_analytics (session_id, started_at, is_human, est_cost)
       VALUES ($1, $2, 0, 999)`,
      ["prior", PRIOR_WINDOW]
    );
    await db.query(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
       VALUES ($1, $2, 200, 100, 7.00)`,
      ["prior", "claude-opus-4-5"]
    );

    const SENTINEL_DATE = "2025-12-01T00:00:00.000Z";
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["sentinel", "completed", SENTINEL_DATE, SENTINEL_DATE]
    );
    await db.query(
      `INSERT INTO session_analytics (session_id, started_at, is_human, est_cost)
       VALUES ($1, $2, 0, 0)`,
      ["sentinel", SENTINEL_DATE]
    );

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );

    const costKpi = delivery.kpis.find((k) => k.key === "cost");
    assert.equal(costKpi?.value, 21.53);
    assert.equal(typeof costKpi?.value, "number");

    assert.equal(costKpi?.deltaPct, 208);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2413: Delivery cost and Utilization sessions scale together across every time band", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-fea2413-");
  try {
    const seed = async (
      id: string,
      startedAt: string,
      cost: number
    ): Promise<void> => {
      await db.query(
        "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, 'completed', $2, $2, $2)",
        [id, startedAt]
      );
      await db.query(
        `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
         VALUES ($1, 'claude-opus-4-5', 100, 50, $2)`,
        [id, cost]
      );
    };
    await seed("d3", "2026-06-19T10:00:00.000Z", 10);
    await seed("d20", "2026-06-02T10:00:00.000Z", 5);
    await seed("d60", "2026-04-23T10:00:00.000Z", 3);
    await seed("d200", "2025-12-04T10:00:00.000Z", 1);

    const costFor = async (period: InsightsPeriod): Promise<number> => {
      const delivery = await computeLocalInsights(
        prisma,
        InsightsSection.Delivery,
        period,
        NOW
      );
      return delivery.kpis.find((k) => k.key === "cost")?.value as number;
    };
    const sessionsFor = async (period: InsightsPeriod): Promise<number> => {
      const util = await computeLocalInsights(
        prisma,
        InsightsSection.Utilization,
        period,
        NOW
      );
      return util.kpis.find((k) => k.key === "sessions")?.value as number;
    };

    assert.equal(await costFor(InsightsPeriod.Week), 10);
    assert.equal(await costFor(InsightsPeriod.Month), 15);
    assert.equal(await costFor(InsightsPeriod.Quarter), 18);
    assert.equal(await costFor(InsightsPeriod.All), 19);

    assert.equal(await sessionsFor(InsightsPeriod.Week), 1);
    assert.equal(await sessionsFor(InsightsPeriod.Month), 2);
    assert.equal(await sessionsFor(InsightsPeriod.Quarter), 3);
    assert.equal(await sessionsFor(InsightsPeriod.All), 4);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2430: cross-midnight activity buckets to the LOCAL day/hour across all storage owners", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-tz-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, metadata, last_activity_at) VALUES ($1, $2, $3, $4, $5, $3)",
      [
        "night",
        "completed",
        CROSS_MIDNIGHT,
        "2026-06-21T04:00:00.000Z",
        JSON.stringify({
          messages: [{ role: "assistant", timestamp: CROSS_MIDNIGHT }],
          tokenSeries: [
            { timestamp: CROSS_MIDNIGHT, model: "m", input: 1, output: 1 },
          ],
        }),
      ]
    );
    await db.query(
      `INSERT INTO session_analytics (session_id, started_at, is_human)
       VALUES ($1, $2, 0)`,
      ["night", CROSS_MIDNIGHT]
    );
    await db.query(
      `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      ["night-ev", "night", "PostToolUse", "Bash", CROSS_MIDNIGHT]
    );
    await db.query(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
       VALUES ($1, $2, 100, 50, 1.5)`,
      ["night", "claude-sonnet-4-5"]
    );
    await db.query(
      `INSERT INTO artifacts
         (id, identity_key, kind, repo_full_name, pr_number,
          observed_at, created_at, last_seen_at)
       VALUES ($1, $2, 'pull_request', 'org/repo', 9, $3, $3, $3)`,
      ["night-pr", "pr:org/repo:9", CROSS_MIDNIGHT]
    );
    await prisma.write((client) =>
      client.$transaction((tx) => rebuildSessionTurnBuckets(tx, ["night"]))
    );

    const utilization = await computeLocalInsights(
      prisma,
      InsightsSection.Utilization,
      "90",
      NOW
    );
    const heatmap = present(utilization.charts.activityHeatmap);
    const cell = heatmap.cells.find(
      (c) => c.day === "2026-06-20" && c.hour === 22
    );
    assert.ok(cell, "expected heatmap cell at 2026-06-20 hour 22 (local)");
    assert.equal(cell.agent, 1);
    assert.equal(
      heatmap.cells.some((c) => c.day === "2026-06-21" && c.hour === 3),
      false,
      "no cell may appear at the UTC day/hour"
    );
    const { days } = heatmap;
    assert.ok(days.includes("2026-06-20"), "axis must contain the local day");
    assert.equal(days.at(-1), "2026-06-21");
    const sessionPoint = utilization.charts.eventActivity.points.find(
      (p) => p.date === "2026-06-20"
    );
    assert.equal(sessionPoint?.values.sessions, 1);
    assert.equal(
      utilization.charts.eventActivity.points.find(
        (p) => p.date === "2026-06-21"
      )?.values.sessions,
      0
    );
    const eventPoint = present(utilization.charts.eventVolume).points.find(
      (p) => p.date === "2026-06-20"
    );
    assert.equal(eventPoint?.values.events, 1);

    const agents = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      "90",
      NOW
    );
    assert.equal(
      present(agents.charts.toolRunsOverTime).points.find(
        (p) => p.date === "2026-06-20"
      )?.values["tool-runs"],
      1
    );
    assert.equal(
      agents.charts.modelUsageOverTime.points.find(
        (p) => p.date === "2026-06-20"
      )?.values["claude-sonnet-4-5"],
      1.5
    );
    assert.equal(
      present(agents.charts.autonomyTrend).points.find(
        (p) => p.date === "2026-06-20"
      )?.values.autonomy,
      100
    );

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );
    assert.equal(
      delivery.charts.prTrend.points.find((p) => p.date === "2026-06-20")
        ?.values.merged,
      1
    );
    assert.equal(
      delivery.charts.prTrend.points.find((p) => p.date === "2026-06-21")
        ?.values.merged,
      0
    );
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3091: events-per-day counts events by their own time, even when the parent session started before the trend window", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-evwin-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["long-runner", "completed", "2026-01-01T00:00:00.000Z", IN_WINDOW]
    );
    await db.query(
      `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      ["late-ev", "long-runner", "PostToolUse", "Bash", IN_WINDOW]
    );

    const utilization = await computeLocalInsights(
      prisma,
      InsightsSection.Utilization,
      "90",
      NOW
    );
    assert.equal(
      present(utilization.charts.eventVolume).points.find(
        (p) => p.date === "2026-06-20"
      )?.values.events,
      1
    );
    assert.equal(
      utilization.charts.eventActivity.points.find(
        (p) => p.date === "2026-06-20"
      )?.values.sessions,
      0
    );
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2430: DST transitions bucket by true local wall-clock (fall-back collapse, spring-forward gap)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "local-insights-dst-"));
  const { db } = await openMigrationDatabase(path.join(dir, "dst.sqlite"));
  try {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS dst_events (
        id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
    await db.query(
      `INSERT INTO dst_events (id, created_at) VALUES
         ('fallback-cdt', '2026-11-01T06:30:00.000Z'),
         ('fallback-cst', '2026-11-01T07:30:00.000Z'),
         ('springfwd',    '2026-03-08T08:30:00.000Z')`
    );
    const rows = await db.query<{ id: string; day: string; hour: number }>(
      `SELECT id,
              strftime('%Y-%m-%d', created_at, 'localtime') AS day,
              CAST(strftime('%H', created_at, 'localtime') AS INTEGER) AS hour
       FROM dst_events ORDER BY id`
    );
    const byId = new Map(
      rows.rows.map((r) => [r.id, { day: r.day, hour: Number(r.hour) }])
    );
    assert.deepEqual(byId.get("fallback-cdt"), { day: "2026-11-01", hour: 1 });
    assert.deepEqual(byId.get("fallback-cst"), { day: "2026-11-01", hour: 1 });
    assert.deepEqual(byId.get("springfwd"), { day: "2026-03-08", hour: 3 });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5828: local Delivery withholds default-sensitive branch coverage without account authority", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-fea3455-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["fea3455-session", "completed", IN_WINDOW, IN_WINDOW]
    );
    for (const [id, prNum] of [
      ["fea3455-m1", 1],
      ["fea3455-m2", 2],
      ["fea3455-open", 3],
    ] as [string, number][]) {
      await db.query(
        `INSERT INTO artifacts
           (id, identity_key, kind, repo_full_name, pr_number,
            created_at, last_seen_at)
         VALUES ($1, $2, 'pull_request', 'org/repo', $3, $4, $4)`,
        [id, `pr:fea3455:${prNum}`, prNum, IN_WINDOW]
      );
    }
    for (const [linkId, artifactId] of [
      ["sal-fea3455-m1", "fea3455-m1"],
      ["sal-fea3455-m2", "fea3455-m2"],
    ] as [string, string][]) {
      await db.query(
        `INSERT INTO session_artifact_links
           (id, session_id, artifact_id, relation, method, evidence,
            extractor_version, observed_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          linkId,
          "fea3455-session",
          artifactId,
          ArtifactRefRelation.Created,
          ArtifactRefMethod.PrCreateOutput,
          "{}",
          1,
          IN_WINDOW,
          IN_WINDOW,
        ]
      );
    }
    for (const [id, branchName] of [
      ["br-a", "feature-a"],
      ["br-b", "feature-b"],
      ["br-main", "main"],
    ] as [string, string][]) {
      await db.query(
        `INSERT INTO artifacts
           (id, identity_key, kind, repo_full_name, branch_name,
            created_at, last_seen_at)
         VALUES ($1, $2, 'branch', 'org/repo', $3, $4, $4)`,
        [id, `branch:fea3455:${branchName}`, branchName, IN_WINDOW]
      );
    }
    await db.query(
      `INSERT INTO pull_requests
         (id, pr_url, pr_number, repo_full_name, branch_name)
       VALUES ($1, $2, $3, 'org/repo', 'feature-a')`,
      ["pr-lifecycle-a", "https://github.com/org/repo/pull/1", 1]
    );

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );
    assert.deepEqual(delivery.charts.prByState, []);
    assert.deepEqual(delivery.charts.branchesWithoutPr, []);
    assert.equal(delivery.charts.checkStatus, undefined);
    assert.equal(
      delivery.tileAvailability?.["chart:checkStatus"],
      "unavailable"
    );
    assert.equal(
      delivery.tileAvailability?.["chart:branchesWithoutPr"],
      "unavailable"
    );
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3537: agent-pipeline graph rolls up nodes by type and edges by parent→child hand-off", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-contract-");
  try {
    await db.query(
      "INSERT INTO sessions (id, status, started_at, ended_at, last_activity_at) VALUES ($1, $2, $3, $4, $3)",
      ["sp", "completed", IN_WINDOW, "2026-06-20T11:00:00.000Z"]
    );
    for (const [id, status, type, subagentType, parentId] of [
      ["m1", "completed", "orchestrator", null, null],
      ["c1", "completed", "subagent", "reviewer", "m1"],
      ["c2", "error", "subagent", "reviewer", "m1"],
    ] as const) {
      await db.query(
        "INSERT INTO agents (id, session_id, status, type, subagent_type, parent_agent_id) VALUES ($1, $2, $3, $4, $5, $6)",
        [id, "sp", status, type, subagentType, parentId]
      );
    }

    const agents = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      "90",
      NOW
    );
    const pipeline = agents.charts.agentPipeline;
    assert.ok(pipeline, "agentPipeline should be present");
    const reviewer = pipeline.nodes.find((n) => n.subagentType === "reviewer");
    assert.equal(reviewer?.total, 2);
    assert.equal(reviewer?.completed, 1);
    assert.equal(reviewer?.errors, 1);
    assert.equal(reviewer?.sessions, 1);
    assert.equal(reviewer?.successRate, 50);
    const orchestrator = pipeline.nodes.find(
      (n) => n.subagentType === "orchestrator"
    );
    assert.equal(orchestrator?.total, 1);
    assert.equal(orchestrator?.successRate, 100);
    assert.deepEqual(pipeline.edges, [
      { source: "orchestrator", target: "reviewer", weight: 2 },
    ]);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

function present<T>(value: T | null | undefined): T {
  if (value == null) {
    throw new Error("local insights must emit this value");
  }
  return value;
}
