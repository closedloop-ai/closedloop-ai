import type { SyncedAgentSessionAttribution } from "./agent-session-sync-contract.js";
import {
  type AttributionRepoSource,
  resolveAttributionRepoFullName,
} from "./attribution-path-memo.js";

export type SessionAttributionResolverCache = {
  attributionByCwd: Map<string, SyncedAgentSessionAttribution | null>;
  repoFullNameByPath: Map<string, string | null>;
};

export function createSessionAttributionResolverCache(): SessionAttributionResolverCache {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

export async function resolveSessionAttributionAsync(
  cwd: string | null,
  cache: SessionAttributionResolverCache
): Promise<SyncedAgentSessionAttribution | undefined> {
  return (await resolveSessionAttributionWithSourceAsync(cwd, cache))
    .attribution;
}

function buildAttribution(
  worktreePath: string,
  repositoryFullName: string | null
): SyncedAgentSessionAttribution | null {
  const attribution: SyncedAgentSessionAttribution = {
    repositoryFullName,
    worktreePath,
  };

  return Object.values(attribution).some((value) => value) ? attribution : null;
}

export type ResolvedSessionAttributionWithSource = {
  attribution: SyncedAgentSessionAttribution | undefined;
  repoSource: AttributionRepoSource | null;
};

export async function resolveSessionAttributionWithSourceAsync(
  cwd: string | null,
  cache: SessionAttributionResolverCache
): Promise<ResolvedSessionAttributionWithSource> {
  if (!cwd) {
    return { attribution: undefined, repoSource: null };
  }

  const cached = cache.attributionByCwd.get(cwd);
  if (cached !== undefined) {
    return { attribution: cached ?? undefined, repoSource: null };
  }

  let repositoryFullName = cache.repoFullNameByPath.get(cwd);
  let repoSource: AttributionRepoSource | null = null;
  if (repositoryFullName === undefined) {
    const resolved = await resolveAttributionRepoFullName(cwd);
    repositoryFullName = resolved.repositoryFullName;
    repoSource = resolved.source;
    cache.repoFullNameByPath.set(cwd, repositoryFullName);
  }

  const attribution = buildAttribution(cwd, repositoryFullName ?? null);
  cache.attributionByCwd.set(cwd, attribution ?? null);
  return { attribution: attribution ?? undefined, repoSource };
}
