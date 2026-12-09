import type {
  InsightsPeriod,
  InsightsSection,
} from "@closedloop-ai/loops-api/insights";
import {
  AGENT_FAILED_STATUS_TERMS,
  AGENT_SUCCESS_STATUS_TERMS,
} from "@repo/api/src/agent-session-status";
import type {
  AnalyticsData,
  DashboardCoreFeatures,
  DashboardListWindow,
  DashboardPlanSummary,
  DashboardPullRequestSummary,
  DashboardSkillSummary,
  DashboardSubAgentSummary,
  DashboardSummary,
  DashboardToolSummary,
  TokenAnalytics,
  WorkflowQueryData,
} from "../../shared/agent-db-contract.js";
import {
  buildDashboardPullRequestSql,
  type SqlitePullRequestRow,
} from "./dashboard-pull-request-sql.js";
import {
  type SqliteToolRow,
  TOOL_SUMMARY_SQL,
} from "./dashboard-recency-sql.js";
import {
  SKILL_SUMMARY_SQL,
  type SqliteSkillRow,
} from "./dashboard-skill-sql.js";
import {
  MAX_DASHBOARD_PLAN_PAGE_LIMIT,
  MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT,
  TERMINAL_STATUS_SET,
} from "./db-constants.js";
import {
  coerceDashboardListWindow,
  compareIsoDesc,
  compareLastUsedThenName,
  localDay,
  nonEmptyString,
  packIdFromSkillName,
  titleFromPlan,
  tokenCountValue,
  toolInvocationPredicate,
} from "./db-helpers.js";
import { computeLocalInsights } from "./local-insights.js";
import {
  excludeNonDeliveryOnlyArtifacts,
  resolveNonDeliveryOnlyArtifactIds,
} from "./non-delivery-artifacts.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { ISO_DATE_PREFIX_GLOB_SQL } from "./session-timestamp-form.js";

function agentSuccessRate(completed: number, errors: number): number {
  const finished = completed + errors;
  return finished > 0 ? (completed / finished) * 100 : 100;
}

const MAX_LOOKBACK_DAYS = 3650;
function normalizeLookbackDays(days: number): number {
  if (!Number.isFinite(days)) {
    return 30;
  }
  return Math.min(Math.max(1, Math.round(days)), MAX_LOOKBACK_DAYS);
}

function agentStatusContainsFilter(
  terms: readonly string[]
): { status: { contains: string } }[] {
  return terms.map((term) => ({ status: { contains: term } }));
}

function agentStatusLikePredicate(terms: readonly string[]): string {
  return terms.map((term) => `lower(status) LIKE '%${term}%'`).join(" OR ");
}

export function createSqliteDashboardQueries(
  prisma: DesktopPrisma,
  nowFn: () => string = () => new Date().toISOString()
) {
  const storeNow = () => new Date(nowFn());
  return {
    async getSummary(): Promise<DashboardSummary> {
      const [
        totalSessions,
        activeSessions,
        totalAgents,
        totalEvents,
        distinctEventTypes,
        tokenTotals,
        recentSessions,
      ] = await Promise.all([
        prisma.client.session.count(),
        prisma.client.session.count({
          where: { status: { notIn: Array.from(TERMINAL_STATUS_SET) } },
        }),
        prisma.client.agent.count(),
        prisma.client.event.count(),
        prisma.client.event.groupBy({
          by: ["eventType"],
          _count: { _all: true },
        }),
        prisma.client.tokenUsage.aggregate({
          _sum: { inputTokens: true, outputTokens: true },
        }),
        prisma.client.session.findMany({
          select: {
            id: true,
            name: true,
            status: true,
            model: true,
            cwd: true,
            startedAt: true,
          },
          orderBy: { startedAt: "desc" },
          take: 10,
        }),
      ]);
      return {
        totalSessions,
        activeSessions,
        totalAgents,
        totalEvents,
        eventTypeCount: distinctEventTypes.length,
        totalTokens:
          tokenCountValue(tokenTotals._sum.inputTokens, "summary.input") +
          tokenCountValue(tokenTotals._sum.outputTokens, "summary.output"),
        recentSessions: recentSessions.map((s) => ({
          id: s.id,
          name: s.name,
          status: s.status,
          model: s.model,
          cwd: s.cwd,
          startedAt: s.startedAt,
        })),
      };
    },
    async getTokenAnalytics(
      now?: Date,
      lookbackDays?: number | null
    ): Promise<TokenAnalytics> {
      const DEFAULT_WINDOW_DAYS = 30;
      const isAllTime = lookbackDays === null;
      const windowDays = isAllTime
        ? null
        : normalizeLookbackDays(lookbackDays ?? DEFAULT_WINDOW_DAYS);
      const ref = now ?? storeNow();
      const upper = new Date(ref);
      upper.setHours(23, 59, 59, 999);
      const upperIso = upper.toISOString();
      let cutoffIso = new Date(0).toISOString();
      if (windowDays !== null) {
        const cutoff = new Date(ref);
        cutoff.setHours(0, 0, 0, 0);
        cutoff.setDate(cutoff.getDate() - (windowDays - 1));
        cutoffIso = cutoff.toISOString();
      }
      const WINDOW_PREDICATE = `created_at GLOB ${ISO_DATE_PREFIX_GLOB_SQL} AND created_at >= ? AND created_at <= ?`;

      const { totals, byModel, byDay } = await prisma.read((reader) =>
        reader.$transaction(async (tx) => {
          const totalRows = await tx.$queryRawUnsafe<
            {
              input_tokens: bigint;
              output_tokens: bigint;
              cache_read_tokens: bigint;
              cache_write_tokens: bigint;
            }[]
          >(
            `SELECT
            COALESCE(SUM(input_tokens), 0) as input_tokens,
            COALESCE(SUM(output_tokens), 0) as output_tokens,
            COALESCE(SUM(cache_read_tokens), 0) as cache_read_tokens,
            COALESCE(SUM(cache_write_tokens), 0) as cache_write_tokens
          FROM token_events
          WHERE ${WINDOW_PREDICATE}`,
            cutoffIso,
            upperIso
          );
          const byModelRows = await tx.$queryRawUnsafe<
            {
              model: string;
              input_tokens: bigint;
              output_tokens: bigint;
              sessions: bigint;
              estimated_cost_usd: number;
            }[]
          >(
            `SELECT model,
            SUM(input_tokens) as input_tokens,
            SUM(output_tokens) as output_tokens,
            COUNT(DISTINCT session_id) as sessions,
            COALESCE(SUM(cost_usd_estimated), 0) as estimated_cost_usd
          FROM token_events
          WHERE model IS NOT NULL AND ${WINDOW_PREDICATE}
          GROUP BY model
          ORDER BY COALESCE(SUM(cost_usd_estimated), 0) DESC`,
            cutoffIso,
            upperIso
          );
          const byDayRows = await tx.$queryRawUnsafe<
            {
              day: string;
              input_tokens: bigint;
              output_tokens: bigint;
              estimated_cost_usd: number;
            }[]
          >(
            `SELECT ${localDay("created_at")} as day,
            SUM(input_tokens) as input_tokens,
            SUM(output_tokens) as output_tokens,
            COALESCE(SUM(cost_usd_estimated), 0) as estimated_cost_usd
          FROM token_events
          WHERE ${WINDOW_PREDICATE}
          GROUP BY ${localDay("created_at")}
          ORDER BY day ASC`,
            cutoffIso,
            upperIso
          );
          return {
            totals: totalRows,
            byModel: byModelRows,
            byDay: byDayRows,
          };
        })
      );

      const t = totals[0];
      return {
        totalInputTokens: tokenCountValue(t?.input_tokens, "analytics.input"),
        totalOutputTokens: tokenCountValue(
          t?.output_tokens,
          "analytics.output"
        ),
        totalCacheReadTokens: tokenCountValue(
          t?.cache_read_tokens,
          "analytics.cache_read"
        ),
        totalCacheWriteTokens: tokenCountValue(
          t?.cache_write_tokens,
          "analytics.cache_write"
        ),
        windowDays: windowDays ?? 0,
        byModel: byModel.map((r) => ({
          model: r.model,
          inputTokens: tokenCountValue(r.input_tokens, "analytics.model.input"),
          outputTokens: tokenCountValue(
            r.output_tokens,
            "analytics.model.output"
          ),
          sessions: Number(r.sessions ?? 0),
          estimatedCostUsd:
            Math.round(Number(r.estimated_cost_usd ?? 0) * 100) / 100,
        })),
        byDay: byDay.map((r) => ({
          day: r.day,
          inputTokens: tokenCountValue(r.input_tokens, "analytics.day.input"),
          outputTokens: tokenCountValue(
            r.output_tokens,
            "analytics.day.output"
          ),
          estimatedCostUsd:
            Math.round(Number(r.estimated_cost_usd ?? 0) * 100) / 100,
        })),
      };
    },
    getInsights(section: InsightsSection, period: InsightsPeriod, now?: Date) {
      return computeLocalInsights(prisma, section, period, now ?? storeNow());
    },
    async getAnalytics(
      now?: Date,
      lookbackDays?: number | null
    ): Promise<AnalyticsData> {
      const refIso = (now ?? storeNow()).toISOString();
      const toolWindow =
        lookbackDays === null
          ? "-100 years"
          : `-${normalizeLookbackDays(lookbackDays ?? 30)} days`;
      const [
        tokens,
        eventsByType,
        toolUsage,
        dailyEvents,
        sessionsByStatus,
        agentsByStatus,
        agentsByType,
        totalSessions,
        totalAgents,
        totalEvents,
      ] = await Promise.all([
        this.getTokenAnalytics(now, lookbackDays),
        prisma.client.event.groupBy({
          by: ["eventType"],
          _count: { _all: true },
        }),
        prisma.read((reader) =>
          reader.$queryRawUnsafe<{ tool_name: string; count: bigint }[]>(
            `SELECT tool_name, COUNT(*) as count FROM events WHERE created_at > strftime('%Y-%m-%dT%H:%M:%fZ', $1, '${toolWindow}') AND ${toolInvocationPredicate("tool_name")} GROUP BY tool_name ORDER BY count DESC LIMIT 20`,
            refIso
          )
        ),
        prisma.read((reader) =>
          reader.$queryRawUnsafe<{ date: string; count: bigint }[]>(
            `SELECT ${localDay("created_at")} as date, COUNT(*) as count FROM events WHERE created_at > strftime('%Y-%m-%dT%H:%M:%fZ', $1, '-365 days') GROUP BY ${localDay("created_at")} ORDER BY date ASC`,
            refIso
          )
        ),
        prisma.client.session.groupBy({
          by: ["status"],
          _count: { _all: true },
        }),
        prisma.client.agent.groupBy({
          by: ["status"],
          _count: { _all: true },
        }),
        prisma.client.agent.groupBy({
          by: ["type"],
          _count: { _all: true },
        }),
        prisma.client.session.count(),
        prisma.client.agent.count(),
        prisma.client.event.count(),
      ]);
      return {
        tokens,
        eventsByType: [...eventsByType]
          .sort((a, b) => b._count._all - a._count._all)
          .map((r) => ({
            eventType: r.eventType,
            count: r._count._all,
          })),
        toolUsage: toolUsage.map((r) => ({
          toolName: r.tool_name,
          count: Number(r.count ?? 0),
        })),
        dailyEvents: dailyEvents.map((r) => ({
          date: r.date,
          count: Number(r.count ?? 0),
        })),
        sessionsByStatus: sessionsByStatus.map((r) => ({
          status: r.status,
          count: r._count._all,
        })),
        agentsByStatus: agentsByStatus.map((r) => ({
          status: r.status,
          count: r._count._all,
        })),
        agentsByType: [...agentsByType]
          .sort((a, b) => b._count._all - a._count._all)
          .map((r) => ({
            type: r.type ?? "unknown",
            count: r._count._all,
          })),
        totalSessions,
        totalAgents,
        totalEvents,
      };
    },
    async getWorkflowData(): Promise<WorkflowQueryData> {
      const totalSessions = await prisma.client.session.count();
      const totalAgents = await prisma.client.agent.count();
      const totalSubagents = await prisma.client.agent.count({
        where: { OR: [{ type: "subagent" }, { parentAgentId: { not: null } }] },
      });
      const completedAgents = await prisma.client.agent.count({
        where: { OR: agentStatusContainsFilter(AGENT_SUCCESS_STATUS_TERMS) },
      });
      const errorAgents = await prisma.client.agent.count({
        where: { OR: agentStatusContainsFilter(AGENT_FAILED_STATUS_TERMS) },
      });
      const mainCount = await prisma.client.agent.count({
        where: {
          parentAgentId: null,
          OR: [{ type: null }, { type: { not: "subagent" } }],
        },
      });
      const outcomes = await prisma.client.session.groupBy({
        by: ["status"],
        _count: { _all: true },
      });
      const { depthRow, durationRow, subagentTypes } =
        await readWorkflowRawRows(prisma);
      const avgDepth = Number(depthRow[0]?.avg ?? 0);
      const successRate = agentSuccessRate(completedAgents, errorAgents);
      const mappedSubagentTypes = subagentTypes.map((row) => ({
        subagentType: row.subagent_type,
        count: Number(row.count ?? 0),
        completed: Number(row.completed ?? 0),
        errors: Number(row.errors ?? 0),
      }));
      return {
        stats: {
          totalSessions,
          totalAgents,
          totalSubagents,
          avgSubagents: totalSessions > 0 ? totalSubagents / totalSessions : 0,
          successRate,
          avgDepth,
          avgDurationSec: Number(durationRow[0]?.avg ?? 0),
          totalCompactions: 0,
          avgCompactions: 0,
        },
        orchestration: {
          sessionCount: totalSessions,
          mainCount,
          subagentTypes: mappedSubagentTypes,
          outcomes: outcomes.map((r) => ({
            status: r.status,
            count: r._count._all,
          })),
          compactions: { total: 0, sessions: 0 },
        },
        effectiveness: mappedSubagentTypes.map((st) => ({
          subagentType: st.subagentType,
          total: st.count,
          completed: st.completed,
          errors: st.errors,
          sessions: 0,
          successRate: agentSuccessRate(st.completed, st.errors),
          avgDuration: null,
          trend: [],
        })),
      };
    },
    async getCoreFeatures(): Promise<DashboardCoreFeatures> {
      const [skills, tools, subagents, plans, pullRequests] = await Promise.all(
        [
          this.getSkills(),
          this.getTools(),
          this.getSubAgents(),
          this.getPlans(),
          this.getPullRequests(),
        ]
      );
      return {
        skills,
        tools,
        subagents,
        plans,
        pullRequests,
      };
    },
    async getSkills(): Promise<DashboardSkillSummary[]> {
      const rows = await prisma.read((reader) =>
        reader.$queryRawUnsafe<SqliteSkillRow[]>(SKILL_SUMMARY_SQL)
      );
      return rows
        .map((row) => {
          const packId = packIdFromSkillName(row.name);
          return {
            id: `${row.harness}:${packId ?? "standalone"}:${row.name}`,
            packId,
            name: row.name,
            harness: row.harness,
            description: row.description,
            installPath: row.install_path,
            invocationCount: Number(row.invocation_count ?? 0),
            lastUsedAt: row.last_used_at,
          };
        })
        .sort(compareLastUsedThenName);
    },
    async getTools(): Promise<DashboardToolSummary[]> {
      const result = await prisma.read((reader) =>
        reader.$queryRawUnsafe<SqliteToolRow[]>(TOOL_SUMMARY_SQL)
      );
      return result.map((row) => ({
        toolName: row.tool_name,
        invocationCount: Number(row.invocation_count ?? 0),
        sessionCount: Number(row.session_count ?? 0),
        lastUsedAt: row.last_used_at ?? null,
      }));
    },
    async getSubAgents(): Promise<DashboardSubAgentSummary[]> {
      const completedStatusPredicate = agentStatusLikePredicate(
        AGENT_SUCCESS_STATUS_TERMS
      );
      const errorStatusPredicate = agentStatusLikePredicate(
        AGENT_FAILED_STATUS_TERMS
      );
      const result = await prisma.read((reader) =>
        reader.$queryRawUnsafe<
          {
            subagent_type: string;
            total: bigint;
            completed: bigint;
            errors: bigint;
            sessions: bigint;
            last_used_at: string | null;
          }[]
        >(`
        SELECT COALESCE(agents.subagent_type, COALESCE(MAX(agents.type), 'unknown')) as subagent_type,
          COUNT(*) as total,
          SUM(CASE WHEN (${completedStatusPredicate}) THEN 1 ELSE 0 END) as completed,
          SUM(CASE WHEN (${errorStatusPredicate}) THEN 1 ELSE 0 END) as errors,
          COUNT(DISTINCT session_id) as sessions,
          MAX(updated_at) as last_used_at
        FROM agents
        WHERE parent_agent_id IS NOT NULL OR type = 'subagent'
        GROUP BY agents.subagent_type
        ORDER BY total DESC, subagent_type ASC
      `)
      );
      return result.map((row) => ({
        subagentType: row.subagent_type,
        total: Number(row.total ?? 0),
        completed: Number(row.completed ?? 0),
        errors: Number(row.errors ?? 0),
        sessions: Number(row.sessions ?? 0),
        lastUsedAt: row.last_used_at ?? null,
      }));
    },
    async getPlans(
      opts?: DashboardListWindow
    ): Promise<DashboardPlanSummary[]> {
      const { limit, offset } = coerceDashboardListWindow(
        opts,
        MAX_DASHBOARD_PLAN_PAGE_LIMIT
      );
      const result = await prisma.read((reader) =>
        reader.$queryRawUnsafe<SqlitePlanRow[]>(`
        SELECT
          s.id AS session_id,
          s.cwd AS cwd,
          s.harness AS harness,
          s.updated_at AS updated_at,
          p.key AS plan_index,
          CASE WHEN p.type = 'object' AND json_type(p.value, '$.content') = 'text'
               THEN json_extract(p.value, '$.content') END AS content,
          CASE WHEN p.type = 'object' AND json_type(p.value, '$.source') = 'text'
               THEN json_extract(p.value, '$.source') END AS source,
          CASE WHEN p.type = 'object' AND json_type(p.value, '$.timestamp') = 'text'
               THEN json_extract(p.value, '$.timestamp') END AS plan_timestamp
        FROM (
          SELECT
            id,
            cwd,
            harness,
            updated_at,
            CASE
              WHEN metadata IS NOT NULL AND json_valid(metadata)
                AND json_type(metadata, '$.plans') = 'array'
              THEN json_extract(metadata, '$.plans')
            END AS plans_json
          FROM sessions
        ) s
        JOIN json_each(COALESCE(s.plans_json, '[]')) p
        ORDER BY s.updated_at DESC, p.key ASC
      `)
      );
      const plans: DashboardPlanSummary[] = [];
      const seen = new Set<string>();
      for (const row of result) {
        const content = nonEmptyString(row.content);
        if (!content) {
          continue;
        }
        const timestamp =
          nonEmptyString(row.plan_timestamp) ?? row.updated_at ?? null;
        const id = `${row.session_id}:plan:${Number(row.plan_index)}`;
        if (seen.has(id)) {
          continue;
        }
        seen.add(id);
        plans.push({
          id,
          sessionId: row.session_id,
          title: titleFromPlan(content),
          source: nonEmptyString(row.source) ?? null,
          content,
          timestamp,
          harness: row.harness,
          cwd: row.cwd,
        });
      }
      plans.sort((a, b) => compareIsoDesc(a.timestamp, b.timestamp));
      return plans.slice(offset, offset + limit);
    },
    async getPullRequests(
      opts?: DashboardListWindow
    ): Promise<DashboardPullRequestSummary[]> {
      const { limit, offset } = coerceDashboardListWindow(
        opts,
        MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT
      );
      const result = await prisma.read(async (reader) => {
        const nonDeliveryOnlyIds =
          await resolveNonDeliveryOnlyArtifactIds(reader);
        return reader.$queryRawUnsafe<SqlitePullRequestRow[]>(
          buildDashboardPullRequestSql(
            excludeNonDeliveryOnlyArtifacts("a.id", nonDeliveryOnlyIds)
          ),
          limit,
          offset
        );
      });
      const pullRequests: DashboardPullRequestSummary[] = [];
      for (const row of result) {
        const number = row.pr_number == null ? null : Number(row.pr_number);
        const repoFullName = row.repo_full_name;
        if (number == null || !repoFullName) {
          continue;
        }
        pullRequests.push({
          id: row.artifact_id,
          sessionId: row.session_id,
          sessionName: row.session_name,
          prUrl:
            row.pr_url ?? `https://github.com/${repoFullName}/pull/${number}`,
          prNumber: number,
          repoFullName,
          branchName: row.branch_name,
          headSha: null,
          title: row.title,
          harness: row.harness,
          observedAt: row.observed_at,
        });
      }
      return pullRequests;
    },
  };
}

async function readWorkflowRawRows(prisma: DesktopPrisma) {
  const completedStatusPredicate = agentStatusLikePredicate(
    AGENT_SUCCESS_STATUS_TERMS
  );
  const errorStatusPredicate = agentStatusLikePredicate(
    AGENT_FAILED_STATUS_TERMS
  );
  const reads = [
    prisma.read((reader) =>
      reader.$queryRawUnsafe<{ avg: number | null }[]>(`
    WITH RECURSIVE agent_depth(id, session_id, depth) AS (
      SELECT id, session_id, 0 FROM agents WHERE parent_agent_id IS NULL
      UNION ALL
      SELECT a.id, a.session_id, ad.depth + 1
      FROM agents a JOIN agent_depth ad ON a.parent_agent_id = ad.id
    )
    SELECT AVG(max_depth) as avg FROM (
      SELECT MAX(depth) as max_depth FROM agent_depth GROUP BY session_id
    ) session_depth
  `)
    ),
    prisma.read((reader) =>
      reader.$queryRawUnsafe<{ avg: number | null }[]>(`
    SELECT AVG(unixepoch(COALESCE(ended_at, updated_at), 'subsec') - unixepoch(started_at, 'subsec')) as avg
    FROM sessions WHERE started_at IS NOT NULL
      AND unixepoch(COALESCE(ended_at, updated_at), 'subsec') >= unixepoch(started_at, 'subsec')
  `)
    ),
    prisma.read((reader) =>
      reader.$queryRawUnsafe<
        {
          subagent_type: string;
          count: bigint;
          completed: bigint;
          errors: bigint;
        }[]
      >(`
    SELECT COALESCE(agents.subagent_type, COALESCE(MAX(agents.type), 'unknown')) as subagent_type,
      COUNT(*) as count,
      SUM(CASE WHEN (${completedStatusPredicate}) THEN 1 ELSE 0 END) as completed,
      SUM(CASE WHEN (${errorStatusPredicate}) THEN 1 ELSE 0 END) as errors
    FROM agents WHERE parent_agent_id IS NOT NULL OR type = 'subagent'
    GROUP BY agents.subagent_type ORDER BY count DESC
  `)
    ),
  ] as const;
  await Promise.allSettled(reads);
  const [depthRow, durationRow, subagentTypes] = await Promise.all(reads);
  return { depthRow, durationRow, subagentTypes };
}

type SqlitePlanRow = {
  session_id: string;
  cwd: string | null;
  harness: string | null;
  updated_at: string | null;
  plan_index: number | bigint;
  content: string | null;
  source: string | null;
  plan_timestamp: string | null;
};
