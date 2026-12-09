import type { SharedAgentSessionRepositoryBreakdown } from "../../shared/shared-agent-sessions-contract.js";
import type { SessionAttributionResolverCache } from "../agent-sync/agent-session-attribution.js";
import type { RepositoryScopedSessionIdsOptions } from "../agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";

type RepositoryTotalsInput = {
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
};

export function sessionRepositoryName(
  session: SyncedAgentSession
): string | null {
  return session.attribution?.repositoryFullName ?? null;
}

export function accumulateUsageRepositoryTotals(
  byRepository: Map<string, SharedAgentSessionRepositoryBreakdown>,
  session: SyncedAgentSession,
  totals: RepositoryTotalsInput
): void {
  const repositoryFullName = sessionRepositoryName(session);
  if (repositoryFullName === null) {
    return;
  }
  const group = byRepository.get(repositoryFullName) ?? {
    repositoryFullName,
    sessionCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimatedCost: 0,
    errorCount: 0,
  };
  group.sessionCount += 1;
  group.inputTokens += totals.inputTokens;
  group.outputTokens += totals.outputTokens;
  group.estimatedCost += totals.estimatedCost;
  byRepository.set(repositoryFullName, group);
}

export function mapAggregateRepoCountsToBreakdowns(
  repoSessionCounts: { repositoryFullName: string; sessionCount: number }[]
): SharedAgentSessionRepositoryBreakdown[] {
  return repoSessionCounts.map((entry) => ({
    repositoryFullName: entry.repositoryFullName,
    sessionCount: entry.sessionCount,
    inputTokens: 0,
    outputTokens: 0,
    estimatedCost: 0,
    errorCount: 0,
  }));
}

export function sessionMatchesRepositoryFilter(
  session: SyncedAgentSession,
  repositories: readonly string[]
): boolean {
  if (repositories.length === 0) {
    return true;
  }
  const repositoryName = sessionRepositoryName(session);
  return repositoryName !== null && repositories.includes(repositoryName);
}

export async function resolveRepositoryScopedSessionIds(
  source: AgentSessionSyncSource,
  repositories: readonly string[],
  cache: SessionAttributionResolverCache,
  options?: RepositoryScopedSessionIdsOptions
): Promise<string[]> {
  if (source.listRepositoryScopedSessionIds) {
    return await source.listRepositoryScopedSessionIds(
      repositories,
      cache,
      options
    );
  }
  const rows = await source.listAllSessionCursorRows();
  return rows.map((row) => row.id);
}

export function canPageRepositoryFilterBeforeHydration(
  source: AgentSessionSyncSource,
  repositories: readonly string[]
): boolean {
  return (
    repositories.length === 0 ||
    source.listRepositoryScopedSessionIds !== undefined
  );
}
