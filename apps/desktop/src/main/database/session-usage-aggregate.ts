import type { SessionAttributionResolverCache } from "../agent-sync/agent-session-attribution.js";
import type { AgentSessionUsageAggregate } from "../agent-sync/agent-session-read-model.js";
import { resolveTokenUsageCostUsd } from "../agent-sync/agent-session-token-cost-resolution.js";
import { cwdExists } from "../enrichment/repo-identity.js";
import { tokenCountValue } from "./db-helpers.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { resolveRepositoryFullNameStoredFirst } from "./repository-facet.js";

export type UsageRepoCountRow = {
  cwd: string | null;
  repo_full_name: string | null;
  session_count: number | string | null;
};

export type UsageRepoSessionCounts = {
  repoSessionCounts: { repositoryFullName: string; sessionCount: number }[];
  fillBackIntents: Map<string, string>;
};

const EXISTENCE_PROBE_CONCURRENCY = 24;

async function probeUncoveredCwds(
  rows: readonly UsageRepoCountRow[],
  cache: SessionAttributionResolverCache
): Promise<void> {
  const uncovered = new Set<string>();
  for (const row of rows) {
    if (row.repo_full_name?.trim()) {
      continue;
    }
    if (row.cwd && !cache.attributionByCwd.has(row.cwd)) {
      uncovered.add(row.cwd);
    }
  }
  const pending = [...uncovered];
  const workers = Array.from(
    { length: Math.min(EXISTENCE_PROBE_CONCURRENCY, pending.length) },
    async () => {
      for (;;) {
        const cwd = pending.pop();
        if (cwd === undefined) {
          return;
        }
        if (!(await cwdExists(cwd))) {
          cache.attributionByCwd.set(cwd, null);
        }
      }
    }
  );
  await Promise.all(workers);
}

export async function resolveUsageRepoSessionCounts(
  rows: readonly UsageRepoCountRow[],
  cache: SessionAttributionResolverCache
): Promise<UsageRepoSessionCounts> {
  await probeUncoveredCwds(rows, cache);
  const fillBackIntents = new Map<string, string>();
  const repoCountByFullName = new Map<string, number>();
  for (const row of rows) {
    const repositoryFullName = await resolveRepositoryFullNameStoredFirst(
      row.cwd,
      row.repo_full_name,
      cache,
      fillBackIntents
    );
    if (repositoryFullName === null) {
      continue;
    }
    repoCountByFullName.set(
      repositoryFullName,
      (repoCountByFullName.get(repositoryFullName) ?? 0) +
        Number(row.session_count ?? 0)
    );
  }
  const repoSessionCounts = [...repoCountByFullName.entries()].map(
    ([repositoryFullName, sessionCount]) => ({
      repositoryFullName,
      sessionCount,
    })
  );
  return { repoSessionCounts, fillBackIntents };
}

export async function applyRepoFullNameFillBacks(
  prisma: DesktopPrisma,
  fillBackIntents: ReadonlyMap<string, string>
): Promise<void> {
  if (fillBackIntents.size === 0) {
    return;
  }
  try {
    await prisma.write(async (writer) => {
      for (const [cwd, repoFullName] of fillBackIntents) {
        await writer.$executeRawUnsafe(
          `UPDATE sessions SET repo_full_name = ?
           WHERE cwd = ? AND (repo_full_name IS NULL OR TRIM(repo_full_name) = '')`,
          repoFullName,
          cwd
        );
      }
    });
  } catch {}
}

export type UsageTokenGroupRow = {
  billing_mode: string | null;
  harness: string | null;
  model: string | null;
  input_tokens: string | null;
  output_tokens: string | null;
  cache_read_tokens: string | null;
  cache_write_tokens: string | null;
  session_count: number | null;
  estimated_cost_usd: number | null;
  invalid_estimated_cost?: number | null;
  unpriced_input_tokens: string | null;
  unpriced_output_tokens: string | null;
  unpriced_cache_read_tokens: string | null;
  unpriced_cache_write_tokens: string | null;
  unpriced_cache_write_1h_tokens: string | null;
};

export type UsageHarnessCountRow = {
  harness: string | null;
  session_count: number | null;
};

export type UsageModelCountRow = {
  model: string | null;
  session_count: number | null;
};

export type UsageUserCountRow = {
  user_id: string | null;
  session_count: number | null;
};

export type UsageBoundsRow = {
  earliest_session_at: string | null;
  latest_session_at: string | null;
};

export type UsageAggregateRows = {
  tokenRows: readonly UsageTokenGroupRow[];
  harnessRows: readonly UsageHarnessCountRow[];
  primaryModelRows: readonly UsageModelCountRow[];
  userRows: readonly UsageUserCountRow[];
  repoRows: readonly UsageRepoCountRow[];
  boundsRow: UsageBoundsRow | null;
};

export async function foldSqliteUsageAggregate(
  prisma: DesktopPrisma,
  rows: UsageAggregateRows,
  cache: SessionAttributionResolverCache,
  readOnly = false
): Promise<AgentSessionUsageAggregate> {
  const {
    tokenRows,
    harnessRows,
    primaryModelRows,
    userRows,
    repoRows,
    boundsRow,
  } = rows;
  const tokenGroups = tokenRows.map((row) => ({
    billingMode: row.billing_mode,
    harness: row.harness,
    model: row.model,
    inputTokens: tokenCountValue(row.input_tokens, "insights.input"),
    outputTokens: tokenCountValue(row.output_tokens, "insights.output"),
    cacheReadTokens: tokenCountValue(
      row.cache_read_tokens,
      "insights.cache_read"
    ),
    cacheWriteTokens: tokenCountValue(
      row.cache_write_tokens,
      "insights.cache_write"
    ),
    sessionCount: Number(row.session_count ?? 0),
    estimatedCostUsd:
      usageAggregateCostUsd(
        row.estimated_cost_usd,
        row.invalid_estimated_cost
      ) +
      (resolveTokenUsageCostUsd({
        session_id: "",
        model: row.model ?? "",
        input_tokens: tokenCountValue(
          row.unpriced_input_tokens,
          "insights.unpriced_input"
        ),
        output_tokens: tokenCountValue(
          row.unpriced_output_tokens,
          "insights.unpriced_output"
        ),
        cache_read_tokens: tokenCountValue(
          row.unpriced_cache_read_tokens,
          "insights.unpriced_cache_read"
        ),
        cache_write_tokens: tokenCountValue(
          row.unpriced_cache_write_tokens,
          "insights.unpriced_cache_write"
        ),
        cache_write_1h_tokens: tokenCountValue(
          row.unpriced_cache_write_1h_tokens,
          "insights.unpriced_cache_write_1h"
        ),
        cost_usd_estimated: null,
      }) ?? 0),
  }));

  const harnessSessionCounts = harnessRows.map((row) => ({
    harness: row.harness,
    sessionCount: Number(row.session_count ?? 0),
  }));

  const primaryModelSessionCounts = primaryModelRows.map((row) => ({
    model: row.model,
    sessionCount: Number(row.session_count ?? 0),
  }));

  const userSessionCounts = userRows.map((row) => ({
    userId: row.user_id,
    sessionCount: Number(row.session_count ?? 0),
  }));

  const { repoSessionCounts, fillBackIntents } =
    await resolveUsageRepoSessionCounts(repoRows, cache);
  if (!readOnly) {
    await applyRepoFullNameFillBacks(prisma, fillBackIntents);
  }

  const totalSessions = harnessSessionCounts.reduce(
    (sum, entry) => sum + entry.sessionCount,
    0
  );

  return {
    totalSessions,
    earliestSessionAt: boundsRow?.earliest_session_at ?? null,
    latestSessionAt: boundsRow?.latest_session_at ?? null,
    tokenGroups,
    harnessSessionCounts,
    primaryModelSessionCounts,
    userSessionCounts,
    repoSessionCounts,
  };
}

export const USAGE_AGGREGATE_UNAVAILABLE_MESSAGE =
  "local usage aggregate unavailable";

function usageAggregateCostUsd(
  value: number | null,
  invalid: number | null | undefined
): number {
  if (Number(invalid ?? 0) !== 0) {
    throw new Error("Invalid persisted Sessions usage cost aggregate");
  }
  if (value === null) {
    return 0;
  }
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("Invalid persisted Sessions usage cost aggregate");
  }
  return value;
}
