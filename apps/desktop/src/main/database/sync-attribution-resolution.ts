import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import {
  resolveSessionAttributionWithSourceAsync,
  type SessionAttributionResolverCache,
} from "../agent-sync/agent-session-attribution.js";
import type { SyncedAgentSessionAttribution } from "../agent-sync/agent-session-sync-contract.js";
import {
  ATTRIBUTION_SPAWN_CONCURRENCY,
  AttributionRepoSource,
  revalidateAttributionRepoFullName,
} from "../agent-sync/attribution-path-memo.js";
import type {
  SqliteArtifactLinkRow,
  SqliteSessionRow,
} from "./db-row-types.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type ResolvedSyncAttribution = SyncedAgentSessionAttribution;

export type RepoFullNameWriteBack = { id: string; repoFullName: string };

export type ResolvedSyncAttributions = {
  bySessionId: Map<string, ResolvedSyncAttribution | null>;
  writeBacks: RepoFullNameWriteBack[];
};

export async function resolveSyncAttributions(
  sessionRows: SqliteSessionRow[],
  cache: SessionAttributionResolverCache,
  artifactLinksBySessionId: Map<string, SqliteArtifactLinkRow[]>
): Promise<ResolvedSyncAttributions> {
  const uniqueCwds = [
    ...new Set(
      sessionRows.flatMap((row) => (row.cwd === null ? [] : [row.cwd]))
    ),
  ];
  const { liveByCwd, unprovenCwds } = await resolveLiveAttributionsByCwd(
    uniqueCwds,
    cache
  );
  await revalidateUnprovenWriteBackValues(
    sessionRows,
    liveByCwd,
    unprovenCwds,
    cache
  );

  const bySessionId = new Map<string, ResolvedSyncAttribution | null>();
  const writeBacks: RepoFullNameWriteBack[] = [];
  for (const row of sessionRows) {
    const live = row.cwd ? (liveByCwd.get(row.cwd) ?? null) : null;
    const liveRepoFullName = live?.repositoryFullName ?? null;
    const storedRepoFullName = row.repo_full_name;

    if (liveRepoFullName) {
      bySessionId.set(row.id, live);
      if (liveRepoFullName !== storedRepoFullName) {
        writeBacks.push({ id: row.id, repoFullName: liveRepoFullName });
      }
      continue;
    }

    if (storedRepoFullName) {
      bySessionId.set(
        row.id,
        applyStoredRepoFullName(live, storedRepoFullName)
      );
      continue;
    }

    const branchRepo = resolveBranchProvenanceRepo(
      artifactLinksBySessionId.get(row.id)
    );
    if (branchRepo) {
      bySessionId.set(row.id, applyStoredRepoFullName(live, branchRepo));
      writeBacks.push({ id: row.id, repoFullName: branchRepo });
      continue;
    }

    bySessionId.set(row.id, live);
  }

  return { bySessionId, writeBacks };
}

export async function persistResolvedRepoFullNames(
  prisma: DesktopPrisma,
  writeBacks: RepoFullNameWriteBack[]
): Promise<void> {
  if (writeBacks.length === 0) {
    return;
  }
  try {
    await prisma.write(async (client) => {
      for (const { id, repoFullName } of writeBacks) {
        try {
          await client.session.updateMany({
            where: { id },
            data: { repoFullName },
          });
        } catch {}
      }
    });
  } catch {}
}

async function resolveLiveAttributionsByCwd(
  uniqueCwds: string[],
  cache: SessionAttributionResolverCache
): Promise<{
  liveByCwd: Map<string, ResolvedSyncAttribution | null>;
  unprovenCwds: Set<string>;
}> {
  const liveByCwd = new Map<string, ResolvedSyncAttribution | null>();
  const unprovenCwds = new Set<string>();
  for (
    let start = 0;
    start < uniqueCwds.length;
    start += ATTRIBUTION_SPAWN_CONCURRENCY
  ) {
    const batch = uniqueCwds.slice(
      start,
      start + ATTRIBUTION_SPAWN_CONCURRENCY
    );
    const resolved = await Promise.all(
      batch.map((cwd) => resolveSessionAttributionWithSourceAsync(cwd, cache))
    );
    for (const [index, resolution] of resolved.entries()) {
      const cwd = batch[index];
      liveByCwd.set(cwd, resolution.attribution ?? null);
      if (resolution.repoSource !== AttributionRepoSource.Live) {
        unprovenCwds.add(cwd);
      }
    }
  }
  return { liveByCwd, unprovenCwds };
}

async function revalidateUnprovenWriteBackValues(
  sessionRows: SqliteSessionRow[],
  liveByCwd: Map<string, ResolvedSyncAttribution | null>,
  unprovenCwds: Set<string>,
  cache: SessionAttributionResolverCache
): Promise<void> {
  const needsRevalidation = new Set<string>();
  for (const row of sessionRows) {
    const cwd = row.cwd;
    if (cwd === null || !unprovenCwds.has(cwd)) {
      continue;
    }
    const liveRepoFullName = liveByCwd.get(cwd)?.repositoryFullName ?? null;
    if (liveRepoFullName !== null && liveRepoFullName !== row.repo_full_name) {
      needsRevalidation.add(cwd);
    }
  }
  for (const cwd of needsRevalidation) {
    const live = liveByCwd.get(cwd) ?? null;
    const lookupPath = live?.worktreePath ?? cwd;
    const revalidated = await revalidateAttributionRepoFullName(lookupPath);
    if (revalidated === (live?.repositoryFullName ?? null)) {
      continue;
    }
    const corrected = withRepositoryFullName(live, revalidated);
    liveByCwd.set(cwd, corrected);
    cache.repoFullNameByPath.set(lookupPath, revalidated);
    cache.attributionByCwd.set(cwd, corrected);
  }
}

function resolveBranchProvenanceRepo(
  links: SqliteArtifactLinkRow[] | undefined
): string | null {
  if (!links) {
    return null;
  }
  let best: string | null = null;
  for (const link of links) {
    if (link.target_kind !== "branch" || !link.repo_full_name) {
      continue;
    }
    if (link.relation === "created") {
      return normalizeRepoFullName(link.repo_full_name);
    }
    best ??= link.repo_full_name;
  }
  return best ? normalizeRepoFullName(best) : null;
}

function applyStoredRepoFullName(
  live: ResolvedSyncAttribution | null,
  storedRepoFullName: string
): ResolvedSyncAttribution {
  if (live) {
    return { ...live, repositoryFullName: storedRepoFullName };
  }
  return {
    repositoryFullName: storedRepoFullName,
    worktreePath: null,
  };
}

function withRepositoryFullName(
  live: ResolvedSyncAttribution | null,
  repositoryFullName: string | null
): ResolvedSyncAttribution | null {
  if (live) {
    return { ...live, repositoryFullName };
  }
  if (repositoryFullName === null) {
    return null;
  }
  return applyStoredRepoFullName(null, repositoryFullName);
}
