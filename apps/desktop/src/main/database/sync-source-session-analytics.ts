import type { SyncedAgentSessionAnalytics } from "@repo/api/src/types/agent-session";
import { MAX_SESSION_ESTIMATED_COST_USD } from "@repo/cost/session-web-search-cost";
import { tokenCountValue } from "./db-helpers.js";
import type {
  SqliteSessionAnalyticsRow,
  SqliteTokenUsageRow,
} from "./db-row-types.js";

export function mapSyncedSessionAnalytics(
  row: SqliteSessionAnalyticsRow | undefined,
  sessionCostUsd: number | null
): SyncedAgentSessionAnalytics | undefined {
  if (!row) {
    return undefined;
  }
  return {
    startedAt: row.started_at,
    startedDay: row.started_day,
    status: row.status,
    harness: row.harness,
    isHuman: row.is_human !== 0,
    humanTurns: row.human_turns,
    agentTurns: row.agent_turns,
    eventCount: row.event_count,
    toolInvocations: row.tool_invocations,
    errorEvents: row.error_events,
    inputTokens: tokenCountValue(row.input_tokens, "analytics.input"),
    outputTokens: tokenCountValue(row.output_tokens, "analytics.output"),
    cacheReadTokens: tokenCountValue(
      row.cache_read_tokens,
      "analytics.cacheRead"
    ),
    cacheWriteTokens: tokenCountValue(
      row.cache_write_tokens,
      "analytics.cacheWrite"
    ),
    estimatedCostUsd: sessionCostUsd,
    runtimeMs: row.runtime_ms,
    updatedAt: row.updated_at,
  };
}

function isTokenUsageWindowFullyPriced(
  rows: readonly Pick<SqliteTokenUsageRow, "cost_usd_estimated">[]
): boolean {
  return rows.every((row) => row.cost_usd_estimated != null);
}

export function resolveSyncedSessionCostUsd(
  analyticsEstCostUsd: number | null | undefined,
  authoritativeCostUsd: number | null | undefined,
  tokenUsageRows: readonly Pick<SqliteTokenUsageRow, "cost_usd_estimated">[]
): number | null {
  const analyticsCostUsd = syncableCostUsd(analyticsEstCostUsd);
  if (analyticsCostUsd !== undefined) {
    return analyticsCostUsd;
  }
  if (!isTokenUsageWindowFullyPriced(tokenUsageRows)) {
    return null;
  }
  return syncableCostUsd(authoritativeCostUsd) ?? null;
}

const SYNCED_SESSION_COST_USD_SCALE = 6;

export function syncableCostUsd(
  value: number | null | undefined
): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  const canonical = Number(value.toFixed(SYNCED_SESSION_COST_USD_SCALE));
  return canonical <= MAX_SESSION_ESTIMATED_COST_USD ? canonical : undefined;
}
