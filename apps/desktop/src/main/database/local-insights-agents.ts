import type {
  AgentPipelineEdge,
  AgentPipelineNode,
  AgentsInsightsResponse,
  KpiStat,
} from "@closedloop-ai/loops-api/insights";
import { KpiFormat, kpi } from "@closedloop-ai/loops-api/insights";
import {
  AGENT_FAILED_STATUS_TERMS,
  AGENT_SUCCESS_STATUS_TERMS,
} from "@repo/api/src/agent-session-status";
import { labelize } from "@repo/api/src/utils/string";
import { SESSIONS_ANALYTICS_DATE_WINDOW_FIELD } from "../../shared/session-date-window-contract.js";
import {
  sessionDateWindowNotNullSql,
  sessionDateWindowTsExpr,
} from "../agent-sync/session-date-window.js";
import { addStorageTokenCounts } from "../cost/token-counts.js";
import {
  type DayCount,
  localDay,
  numberOrZero as num,
  tokenCountValue,
  toolInvocationPredicate,
} from "./db-helpers.js";
import { windowPopulationField } from "./local-insights-population.js";
import type { Range } from "./local-insights-range.js";
import { buildModelSeries, gapFilledSeries } from "./local-insights-series.js";
import { computeLocalSpendByOutcome } from "./local-insights-spend.js";
import { currentWindowSpendScopeSql } from "./local-insights-window-sql.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  allocateModelSpendBuckets,
  allocateRoundedUsdValues,
} from "./usd-allocation.js";

export async function computeAgents(
  prisma: DesktopPrisma,
  range: Range
): Promise<AgentsInsightsResponse> {
  const windowTs = sessionDateWindowTsExpr(
    SESSIONS_ANALYTICS_DATE_WINDOW_FIELD
  );
  const windowNotNull = sessionDateWindowNotNullSql(
    SESSIONS_ANALYTICS_DATE_WINDOW_FIELD
  );
  const totals = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      {
        input_tokens: bigint;
        output_tokens: bigint;
        cache_read_tokens: bigint;
        cache_write_tokens: bigint;
        tokens: bigint;
        models: bigint;
      }[]
    >(
      `SELECT COALESCE(SUM(COALESCE(t.input_tokens, 0) + COALESCE(t.baseline_input, 0)), 0) AS input_tokens,
              COALESCE(SUM(COALESCE(t.output_tokens, 0) + COALESCE(t.baseline_output, 0)), 0) AS output_tokens,
              COALESCE(SUM(COALESCE(t.cache_read_tokens, 0) + COALESCE(t.baseline_cache_read, 0)), 0) AS cache_read_tokens,
              COALESCE(SUM(COALESCE(t.cache_write_tokens, 0) + COALESCE(t.baseline_cache_write, 0)), 0) AS cache_write_tokens,
              COALESCE(SUM(COALESCE(t.input_tokens, 0) + COALESCE(t.baseline_input, 0)
                         + COALESCE(t.output_tokens, 0) + COALESCE(t.baseline_output, 0)), 0) AS tokens,
              COUNT(DISTINCT t.model) AS models
       FROM token_usage t
       JOIN sessions s ON s.id = t.session_id
       WHERE ${windowNotNull}
         AND ${windowTs} BETWEEN $1 AND $2
         AND t.model IS NOT NULL`,
      range.startIso,
      range.endIso
    )
  );
  const [toolUsage, agentsByStatus, agentsByType] = await Promise.all([
    prisma.read((reader) =>
      reader.$queryRawUnsafe<
        { tool_name: string; n: bigint; total: bigint; categories: bigint }[]
      >(
        `SELECT e.tool_name AS tool_name,
                COUNT(*) AS n,
                SUM(COUNT(*)) OVER () AS total,
                COUNT(*) OVER () AS categories
         FROM events e
         JOIN sessions s ON s.id = e.session_id
         WHERE ${toolInvocationPredicate("e.tool_name")}
           AND s.started_at IS NOT NULL
           AND s.started_at BETWEEN $1 AND $2
         GROUP BY e.tool_name
         ORDER BY n DESC, e.tool_name ASC
         LIMIT 20`,
        range.startIso,
        range.endIso
      )
    ),
    prisma.client.agent.groupBy({
      by: ["status"],
      where: {
        session: { startedAt: { gte: range.startIso, lte: range.endIso } },
      },
      _count: { _all: true },
    }),
    prisma.client.agent.groupBy({
      by: ["type"],
      where: {
        session: { startedAt: { gte: range.startIso, lte: range.endIso } },
      },
      _count: { _all: true },
    }),
  ]);
  const statusLike = (col: string, terms: readonly string[]) =>
    terms.map((term) => `lower(${col}) LIKE '%${term}%'`).join(" OR ");
  const [agentPipelineNodeRows, agentPipelineEdgeRows] = await Promise.all([
    prisma.read((reader) =>
      reader.$queryRawUnsafe<
        {
          subagent_type: string;
          total: bigint;
          completed: bigint;
          errors: bigint;
          sessions: bigint;
          avg_duration: number | null;
        }[]
      >(
        `SELECT
           COALESCE(NULLIF(TRIM(a.subagent_type), ''), NULLIF(TRIM(a.type), ''), 'unknown') AS subagent_type,
           COUNT(*) AS total,
           SUM(CASE WHEN (${statusLike("a.status", AGENT_SUCCESS_STATUS_TERMS)}) THEN 1 ELSE 0 END) AS completed,
           SUM(CASE WHEN (${statusLike("a.status", AGENT_FAILED_STATUS_TERMS)}) THEN 1 ELSE 0 END) AS errors,
           COUNT(DISTINCT a.session_id) AS sessions,
           AVG(
             CASE
               WHEN a.started_at IS NOT NULL AND COALESCE(a.ended_at, a.updated_at) IS NOT NULL
               THEN unixepoch(COALESCE(a.ended_at, a.updated_at), 'subsec') - unixepoch(a.started_at, 'subsec')
               ELSE NULL
             END
           ) AS avg_duration
         FROM agents a
         JOIN sessions s ON s.id = a.session_id
         WHERE s.started_at IS NOT NULL
           AND s.started_at BETWEEN $1 AND $2
         GROUP BY subagent_type
         ORDER BY total DESC
         LIMIT 50`,
        range.startIso,
        range.endIso
      )
    ),
    prisma.read((reader) =>
      reader.$queryRawUnsafe<
        { source: string; target: string; weight: bigint }[]
      >(
        `SELECT
           COALESCE(NULLIF(TRIM(p.subagent_type), ''), NULLIF(TRIM(p.type), ''), 'unknown') AS source,
           COALESCE(NULLIF(TRIM(c.subagent_type), ''), NULLIF(TRIM(c.type), ''), 'unknown') AS target,
           COUNT(*) AS weight
         FROM agents c
         JOIN agents p ON c.parent_agent_id = p.id
         JOIN sessions s ON s.id = c.session_id
         WHERE s.started_at IS NOT NULL
           AND s.started_at BETWEEN $1 AND $2
         GROUP BY source, target
         ORDER BY weight DESC
         LIMIT 50`,
        range.startIso,
        range.endIso
      )
    ),
  ]);
  const agentPipelineNodes: AgentPipelineNode[] = agentPipelineNodeRows.map(
    (row) => {
      const completed = num(row.completed);
      const errors = num(row.errors);
      const finished = completed + errors;
      return {
        subagentType: row.subagent_type,
        total: num(row.total),
        completed,
        errors,
        sessions: num(row.sessions),
        successRate: finished > 0 ? (completed / finished) * 100 : 100,
        avgDuration: row.avg_duration == null ? null : row.avg_duration,
        trend: [],
      };
    }
  );
  const agentPipelineEdges: AgentPipelineEdge[] = agentPipelineEdgeRows.map(
    (row) => ({
      source: row.source,
      target: row.target,
      weight: num(row.weight),
    })
  );
  const toolsOverTime = await prisma.read((reader) =>
    reader.$queryRawUnsafe<DayCount[]>(
      `-- ISS-5493: shares toolInvocationPredicate with the tools KPI and
       -- toolUsage above and with the analytics byTool breakdown, so all four
       -- report the same corpus. See that helper for why NULL alone was wrong.
       SELECT ${localDay("s.started_at")} AS day,
              COUNT(*) AS n
       FROM events e
       JOIN sessions s ON s.id = e.session_id
       WHERE ${toolInvocationPredicate("e.tool_name")}
         AND s.started_at IS NOT NULL
         AND s.started_at BETWEEN $1 AND $2
       GROUP BY day`,
      range.trendStartIso,
      range.elapsedEndIso
    )
  );
  const modelSpendRows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<{ model: string; total: number; value: number }[]>(
      `WITH scopedModelSpend AS (
         SELECT t.model AS model, t.cost_usd_estimated AS cost
         ${currentWindowSpendScopeSql(SESSIONS_ANALYTICS_DATE_WINDOW_FIELD)}
           AND t.model IS NOT NULL
       ), modelSpendTotal AS (
         SELECT COALESCE(SUM(cost), 0) AS total
         FROM scopedModelSpend
       )
       SELECT spend.model AS model,
              COALESCE(SUM(spend.cost), 0) AS value,
              totals.total AS total
       FROM scopedModelSpend spend
       CROSS JOIN modelSpendTotal totals
       GROUP BY spend.model, totals.total
       ORDER BY COALESCE(SUM(spend.cost), 0) DESC`,
      range.startIso,
      range.endIso
    )
  );
  const overTime = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      {
        day: string;
        model: string;
        value: number;
        tokens: number | bigint;
      }[]
    >(
      `SELECT ${localDay(windowTs)} AS day,
              t.model AS model,
              COALESCE(SUM(t.cost_usd_estimated), 0) AS value,
              COALESCE(
                SUM(
                  COALESCE(t.input_tokens, 0) + COALESCE(t.baseline_input, 0)
                  + COALESCE(t.output_tokens, 0) + COALESCE(t.baseline_output, 0)
                  + COALESCE(t.cache_read_tokens, 0) + COALESCE(t.baseline_cache_read, 0)
                  + COALESCE(t.cache_write_tokens, 0) + COALESCE(t.baseline_cache_write, 0)
                ),
                0
              ) AS tokens
       FROM token_usage t
       JOIN sessions s ON s.id = t.session_id
       WHERE ${windowNotNull}
         AND ${windowTs} BETWEEN $1 AND $2 AND t.model IS NOT NULL
       GROUP BY day, t.model`,
      range.trendStartIso,
      range.elapsedEndIso
    )
  );
  const autonomyRows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<{ day: string; agent: bigint; total: bigint }[]>(
      `SELECT ${localDay("b.ts")} AS day,
              SUM(CASE WHEN b.turn_kind = 'agent' THEN b.turn_count ELSE 0 END) AS agent,
              SUM(b.turn_count) AS total
       FROM session_turn_bucket b
       JOIN sessions s ON s.id = b.session_id
       WHERE s.started_at IS NOT NULL AND s.started_at BETWEEN $1 AND $2
       GROUP BY day
       HAVING day IS NOT NULL`,
      range.trendStartIso,
      range.elapsedEndIso
    )
  );
  const autonomy = autonomyRows.map((r) => {
    const total = num(r.total);
    return {
      day: r.day,
      median: total > 0 ? (100.0 * num(r.agent)) / total : 0,
    };
  });

  const row = totals[0];
  const inputTokens = tokenCountValue(
    row?.input_tokens,
    "insights.agents.input_tokens"
  );
  const outputTokens = tokenCountValue(
    row?.output_tokens,
    "insights.agents.output_tokens"
  );
  const cacheReadTokens = tokenCountValue(
    row?.cache_read_tokens,
    "insights.agents.cache_read_tokens"
  );
  const cacheWriteTokens = tokenCountValue(
    row?.cache_write_tokens,
    "insights.agents.cache_write_tokens"
  );
  const cacheTokens = addStorageTokenCounts(
    cacheReadTokens,
    cacheWriteTokens,
    "insights.agents.cache_tokens"
  );
  const spendByOutcome = await computeLocalSpendByOutcome(
    prisma,
    currentWindowSpendScopeSql(SESSIONS_ANALYTICS_DATE_WINDOW_FIELD),
    range.startIso,
    range.endIso,
    allocateRoundedUsdValues
  );
  const roundedBreakdown = allocateModelSpendBuckets(modelSpendRows);
  const kpis: KpiStat[] = [
    kpi(
      "tokens",
      "Tokens",
      tokenCountValue(row?.tokens, "insights.agents.tokens"),
      KpiFormat.Tokens,
      "consumed in range"
    ),
    kpi(
      "input-tokens",
      "Input tokens",
      inputTokens,
      KpiFormat.Tokens,
      "prompt tokens"
    ),
    kpi(
      "output-tokens",
      "Output tokens",
      outputTokens,
      KpiFormat.Tokens,
      "completion tokens"
    ),
    kpi(
      "cache-tokens",
      "Cache saved",
      cacheTokens,
      KpiFormat.Tokens,
      "cache read/write tokens"
    ),
    kpi(
      "models",
      "Models in use",
      num(row?.models),
      KpiFormat.Number,
      "distinct models"
    ),
    kpi(
      "tool-runs",
      "Tool runs",
      num(toolUsage[0]?.total),
      KpiFormat.Number,
      "tool invocations"
    ),
  ];

  const modelSeries = buildModelSeries(overTime, range);

  return {
    kpis,
    charts: {
      modelUsageOverTime: modelSeries.spend,
      modelTokensOverTime: modelSeries.tokens,
      autonomyTrend: gapFilledSeries(
        new Map(autonomy.map((r) => [r.day, num(r.median)])),
        range,
        { key: "autonomy", label: "Autonomy" },
        null
      ),
      modelBreakdown: modelSpendRows.map((r) => ({
        key: r.model,
        label: r.model,
        value: roundedBreakdown[r.model] ?? 0,
      })),
      tokenDistribution: [
        { key: "input", label: "Input", value: inputTokens },
        { key: "output", label: "Output", value: outputTokens },
        { key: "cache-read", label: "Cache read", value: cacheReadTokens },
        { key: "cache-write", label: "Cache write", value: cacheWriteTokens },
      ],
      toolUsage: toolUsage.map((row) => ({
        key: row.tool_name,
        label: row.tool_name,
        value: num(row.n),
        ...windowPopulationField(row),
      })),
      agentsByStatus: [...agentsByStatus]
        .sort((a, b) => b._count._all - a._count._all)
        .map((g) => ({
          key: g.status,
          label: labelize(g.status),
          value: num(g._count._all),
        })),
      agentsByType: [...agentsByType]
        .sort((a, b) => b._count._all - a._count._all)
        .map((g) => ({
          key: g.type ?? "unknown",
          label: labelize(g.type ?? "unknown"),
          value: num(g._count._all),
        })),
      toolRunsOverTime: gapFilledSeries(
        new Map(toolsOverTime.map((row) => [row.day, num(row.n)])),
        range,
        { key: "tool-runs", label: "Tool runs" }
      ),
      agentPipeline: {
        nodes: agentPipelineNodes,
        edges: agentPipelineEdges,
      },
      spendByOutcome,
    },
  };
}
