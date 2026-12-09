import {
  resolveSessionAttributionAsync,
  type SessionAttributionResolverCache,
} from "../agent-sync/agent-session-attribution.js";
import type { AgentSessionAnalyticsRepositoryGroup } from "../agent-sync/agent-session-read-model.js";
import { resolveTokenUsageCostUsd } from "../agent-sync/agent-session-token-cost-resolution.js";
import { createAttributionYieldCadence } from "../agent-sync/attribution-path-memo.js";
import { cwdExists } from "../enrichment/repo-identity.js";
import { nullableNumber, tokenCountValue } from "./db-helpers.js";

async function resolveCwdRepositoryFullName(
  cwd: string | null,
  cache: SessionAttributionResolverCache
): Promise<string | null> {
  const attribution = await resolveSessionAttributionAsync(cwd, cache);
  return attribution?.repositoryFullName ?? null;
}

async function resolveRepositoryFullNameStoredFirst(
  cwd: string | null,
  storedRepoFullName: string | null,
  cache: SessionAttributionResolverCache,
  fillBackIntents?: Map<string, string>
): Promise<string | null> {
  const stored = storedRepoFullName?.trim();
  if (stored) {
    return stored;
  }
  if (!cwd) {
    return null;
  }
  const cached = cache.attributionByCwd.get(cwd);
  if (cached !== undefined) {
    return cached?.repositoryFullName ?? null;
  }
  if (!(await cwdExists(cwd))) {
    cache.attributionByCwd.set(cwd, null);
    return null;
  }
  const live = await resolveCwdRepositoryFullName(cwd, cache);
  if (live !== null) {
    fillBackIntents?.set(cwd, live);
  }
  return live;
}

async function resolveAnalyticsRepositoryGroups(
  repoRows: {
    cwd: string | null;
    repo_full_name: string | null;
    session_count: number | string | null;
    input_tokens: string | null;
    output_tokens: string | null;
    error_count: number | string | null;
  }[],
  repoCostRows: {
    cwd: string | null;
    repo_full_name: string | null;
    model: string | null;
    estimated_cost_usd: number | null;
    unpriced_input_tokens: string | null;
    unpriced_output_tokens: string | null;
    unpriced_cache_read_tokens: string | null;
    unpriced_cache_write_tokens: string | null;
    unpriced_cache_write_1h_tokens: string | null;
  }[],
  cache: SessionAttributionResolverCache
): Promise<AgentSessionAnalyticsRepositoryGroup[]> {
  const groups = new Map<string, AgentSessionAnalyticsRepositoryGroup>();
  const ensureGroup = (
    repositoryFullName: string
  ): AgentSessionAnalyticsRepositoryGroup => {
    const existing = groups.get(repositoryFullName);
    if (existing) {
      return existing;
    }
    const created: AgentSessionAnalyticsRepositoryGroup = {
      repositoryFullName,
      sessionCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCost: 0,
      errorCount: 0,
    };
    groups.set(repositoryFullName, created);
    return created;
  };

  const repoYieldTick = createAttributionYieldCadence();
  for (const row of repoRows) {
    await repoYieldTick();
    const repositoryFullName = await resolveRepositoryFullNameStoredFirst(
      row.cwd,
      row.repo_full_name,
      cache
    );
    if (repositoryFullName === null) {
      continue;
    }
    const group = ensureGroup(repositoryFullName);
    group.sessionCount += Number(row.session_count ?? 0);
    group.inputTokens += tokenCountValue(
      row.input_tokens,
      "analytics.repo.input"
    );
    group.outputTokens += tokenCountValue(
      row.output_tokens,
      "analytics.repo.output"
    );
    group.errorCount += Number(row.error_count ?? 0);
  }

  const costYieldTick = createAttributionYieldCadence();
  for (const row of repoCostRows) {
    await costYieldTick();
    const repositoryFullName = await resolveRepositoryFullNameStoredFirst(
      row.cwd,
      row.repo_full_name,
      cache
    );
    if (repositoryFullName === null) {
      continue;
    }
    const group = ensureGroup(repositoryFullName);
    group.estimatedCost +=
      (nullableNumber(row.estimated_cost_usd) ?? 0) +
      (resolveTokenUsageCostUsd({
        session_id: "",
        model: row.model ?? "",
        input_tokens: tokenCountValue(
          row.unpriced_input_tokens,
          "analytics.repo.unpriced_input"
        ),
        output_tokens: tokenCountValue(
          row.unpriced_output_tokens,
          "analytics.repo.unpriced_output"
        ),
        cache_read_tokens: tokenCountValue(
          row.unpriced_cache_read_tokens,
          "analytics.repo.unpriced_cache_read"
        ),
        cache_write_tokens: tokenCountValue(
          row.unpriced_cache_write_tokens,
          "analytics.repo.unpriced_cache_write"
        ),
        cache_write_1h_tokens: tokenCountValue(
          row.unpriced_cache_write_1h_tokens,
          "analytics.repo.unpriced_cache_write_1h"
        ),
        cost_usd_estimated: null,
      }) ?? 0);
  }
  return [...groups.values()];
}

export {
  resolveAnalyticsRepositoryGroups,
  resolveRepositoryFullNameStoredFirst,
};
