import type {
  ComponentModelTrendResponse,
  SkillLoadedResponse,
  SubagentFrequencyResponse,
} from "@repo/api/src/types/agent-component";
import { normalizeComponentKey } from "@repo/api/src/types/agent-component-analytics";
import { localCutoffDay, localDay } from "../database/db-helpers.js";
import {
  allOrNothingCanonicalSortSql,
  canonicalRankingKeySql,
} from "../database/session-timestamp-form.js";
import {
  rawKeyInClause,
  versionHashScopeClause,
} from "./hash-scope-predicates.js";
import {
  type AgentComponentsReadPrisma,
  matchingUsageRawKeys,
} from "./shared-agent-components-api.js";

const AgentComponentKindSubagent = "subagent";
const AgentComponentKindSkill = "skill";

export async function queryComponentModelTrend(
  prisma: AgentComponentsReadPrisma,
  componentKind: string,
  componentKey: string,
  modelArg: string | null,
  windowDays: number,
  fingerprint: string | null = null
): Promise<ComponentModelTrendResponse> {
  const cutoffDay = localCutoffDay(windowDays);

  const modelFilter_ = modelArg ? "AND te.model = ?" : "";
  const latencyModelFilter_ = modelArg ? "AND car.model = ?" : "";
  const modelArgs_ = modelArg ? [modelArg] : [];

  const rawKeys = await matchingUsageRawKeys(
    prisma,
    componentKind,
    componentKey
  );
  const keyIn = rawKeyInClause(rawKeys);
  const acsuKeyIn = rawKeyInClause(rawKeys, "acsu.component_key");
  const versionScope = versionHashScopeClause(fingerprint);
  const acsuVersionScope = versionHashScopeClause(
    fingerprint,
    "acsu.component_version_hash"
  );

  const tokenRows = await prisma.client.$queryRawUnsafe<
    {
      day: string;
      model: string;
      input_tokens: bigint;
      output_tokens: bigint;
      cache_read_tokens: bigint;
      cache_write_tokens: bigint;
      cost_usd: number | null;
    }[]
  >(
    `SELECT
      ${localDay("s.started_at")} AS day,
      te.model,
      COALESCE(SUM(te.input_tokens), 0) AS input_tokens,
      COALESCE(SUM(te.output_tokens), 0) AS output_tokens,
      COALESCE(SUM(te.cache_read_tokens), 0) AS cache_read_tokens,
      COALESCE(SUM(te.cache_write_tokens), 0) AS cache_write_tokens,
      COALESCE(SUM(te.cost_usd_estimated), 0) AS cost_usd
    FROM (
      -- FEA-2990: a session may now hold several usage rows for one component
      -- (one per git_branch). Collapse to one session row before the token
      -- join so per-branch splits don't fan out the sums.
      SELECT DISTINCT session_id
      FROM agent_component_session_usage
      WHERE component_kind = ? AND ${keyIn.clause}${versionScope.clause}
    ) acsu
    INNER JOIN sessions s ON s.id = acsu.session_id
    INNER JOIN token_events te ON te.session_id = acsu.session_id
    -- FEA-3006 / FEA-2430: bucket the Day axis by the session's LOCAL day
    -- (localDay of the raw started_at), never the storage-only UTC started_day
    -- column, so this panel agrees with the rest of Insights.
    WHERE ${localDay("s.started_at")} >= ?
      ${modelFilter_}
    GROUP BY day, te.model
    ORDER BY day ASC, te.model ASC`,
    componentKind,
    ...keyIn.params,
    ...versionScope.params,
    cutoffDay,
    ...modelArgs_
  );

  const latencyRows = await prisma.client.$queryRawUnsafe<
    {
      day: string;
      model: string;
      avg_ms: number | null;
      max_ms: number | null;
    }[]
  >(
    `SELECT
      ${localDay("s.started_at")} AS day,
      car.model,
      AVG(car.duration_ms) AS avg_ms,
      MAX(car.duration_ms) AS max_ms
    FROM (
      -- FEA-2990: collapse per-branch usage rows to one session row before the
      -- api-request join so per-branch splits don't fan out the AVG/MAX latency
      -- aggregates.
      SELECT DISTINCT session_id
      FROM agent_component_session_usage
      WHERE component_kind = ? AND ${keyIn.clause}${versionScope.clause}
    ) acsu
    INNER JOIN sessions s ON s.id = acsu.session_id
    INNER JOIN claude_code_api_request car ON car.session_id = acsu.session_id
    -- FEA-3006 / FEA-2430: bucket by the session's LOCAL day, not the
    -- storage-only UTC started_day column.
    WHERE ${localDay("s.started_at")} >= ?
      ${latencyModelFilter_}
    GROUP BY day, car.model
    ORDER BY day ASC, car.model ASC`,
    componentKind,
    ...keyIn.params,
    ...versionScope.params,
    cutoffDay,
    ...modelArgs_
  );

  const compactionRows = await prisma.client.$queryRawUnsafe<
    { day: string; model: string; compaction_count: bigint }[]
  >(
    `SELECT
      ${localDay("s.started_at")} AS day,
      te.model,
      COUNT(DISTINCT acsu.session_id) AS compaction_count
    FROM agent_component_session_usage acsu
    INNER JOIN sessions s ON s.id = acsu.session_id
    INNER JOIN token_events te ON te.session_id = acsu.session_id
    INNER JOIN events ev
      ON ev.session_id = acsu.session_id
      AND ev.event_type = 'Compaction'
    WHERE acsu.component_kind = ?
      AND ${acsuKeyIn.clause}${acsuVersionScope.clause}
      -- FEA-3006 / FEA-2430: bucket by the session's LOCAL day, not the
      -- storage-only UTC started_day column.
      AND ${localDay("s.started_at")} >= ?
      ${modelFilter_}
    GROUP BY day, te.model`,
    componentKind,
    ...acsuKeyIn.params,
    ...acsuVersionScope.params,
    cutoffDay,
    ...modelArgs_
  );

  const latencyByKey = new Map<
    string,
    { avg_ms: number | null; max_ms: number | null }
  >();
  for (const r of latencyRows) {
    latencyByKey.set(`${r.day}:${r.model}`, {
      avg_ms: r.avg_ms,
      max_ms: r.max_ms,
    });
  }
  const compactionByKey = new Map<string, number>();
  for (const r of compactionRows) {
    compactionByKey.set(`${r.day}:${r.model}`, Number(r.compaction_count));
  }

  const points = tokenRows.map((r) => {
    const key = `${r.day}:${r.model}`;
    const latency = latencyByKey.get(key);
    return {
      day: r.day,
      model: r.model,
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      cacheReadTokens: Number(r.cache_read_tokens),
      cacheWriteTokens: Number(r.cache_write_tokens),
      estimatedCostUsd: r.cost_usd ?? null,
      latencyAvgMs: latency?.avg_ms ?? null,
      latencyMaxMs: latency?.max_ms ?? null,
      compactionCount: compactionByKey.get(key) ?? 0,
    };
  });

  return {
    componentKind,
    componentKey,
    windowDays,
    points,
  };
}

export async function querySubagentFrequency(
  prisma: AgentComponentsReadPrisma,
  subagentKey: string,
  windowDays: number,
  fingerprint: string | null = null
): Promise<SubagentFrequencyResponse> {
  const cutoffDay = localCutoffDay(windowDays);

  const subagentKeyIn = rawKeyInClause(
    await matchingUsageRawKeys(prisma, AgentComponentKindSubagent, subagentKey),
    "acsu.component_key"
  );
  const acsuVersionScope = versionHashScopeClause(
    fingerprint,
    "acsu.component_version_hash"
  );

  const rows = await prisma.client.$queryRawUnsafe<
    { day: string; session_count: bigint; invocations: bigint }[]
  >(
    `SELECT
      ${localDay("s.started_at")} AS day,
      COUNT(DISTINCT acsu.session_id) AS session_count,
      SUM(acsu.invocations) AS invocations
    FROM agent_component_session_usage acsu
    INNER JOIN sessions s ON s.id = acsu.session_id
    WHERE acsu.component_kind = 'subagent'
      AND ${subagentKeyIn.clause}${acsuVersionScope.clause}
      -- FEA-3006 / FEA-2430: bucket by the session's LOCAL day, not the
      -- storage-only UTC started_day column.
      AND ${localDay("s.started_at")} >= ?
    GROUP BY day
    ORDER BY day ASC`,
    ...subagentKeyIn.params,
    ...acsuVersionScope.params,
    cutoffDay
  );

  return {
    subagentKey,
    windowDays,
    points: rows.map((r) => ({
      day: r.day,
      sessionCount: Number(r.session_count),
      invocations: Number(r.invocations),
    })),
  };
}

export async function queryIsSkillLoaded(
  prisma: AgentComponentsReadPrisma,
  skillKey: string,
  fingerprint: string | null = null
): Promise<SkillLoadedResponse> {
  const usageKeyIn = rawKeyInClause(
    await matchingUsageRawKeys(prisma, AgentComponentKindSkill, skillKey)
  );
  const versionScope = versionHashScopeClause(fingerprint);

  const [inventoryRows, usageRow] = await Promise.all([
    prisma.client.agentComponent.findMany({
      where: { componentKind: AgentComponentKindSkill },
      select: { componentKey: true, name: true },
    }),
    prisma.client.$queryRawUnsafe<
      {
        total_invocations: bigint;
        last_used_at: string | null;
        last_used_sort: string | null;
      }[]
    >(
      `SELECT
        COALESCE(SUM(invocations), 0) AS total_invocations,
        last_invoked_at AS last_used_at,
        MAX(last_used_sort) AS last_used_sort
      FROM (
        SELECT
          invocations,
          last_invoked_at,
          ${allOrNothingCanonicalSortSql("canonical_last_invoked_at", "last_invoked_at", "")} AS last_used_sort
        FROM (
          SELECT
            invocations,
            last_invoked_at,
            ${canonicalRankingKeySql("last_invoked_at")} AS canonical_last_invoked_at
          FROM agent_component_session_usage
          WHERE component_kind = 'skill'
            AND ${usageKeyIn.clause}${versionScope.clause}
        )
      )`,
      ...usageKeyIn.params,
      ...versionScope.params
    ),
  ]);
  const existsInInventory = inventoryRows.some(
    (row) => normalizeComponentKey(row.componentKey, row.name) === skillKey
  );

  const usage = usageRow[0];
  const totalInvocations = Number(usage?.total_invocations ?? 0);

  return {
    skillKey,
    existsInInventory,
    hasUsage: totalInvocations > 0,
    totalInvocations,
    lastUsedAt: usage?.last_used_at ?? null,
  };
}
