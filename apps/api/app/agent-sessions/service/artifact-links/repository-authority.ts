import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import {
  type NormalizedPersistedRepositoryDefaultAuthority,
  normalizePersistedRepositoryDefaultAuthority,
} from "@repo/api/src/types/repository-default-identity";
import type {
  SyncedArtifactRef,
  SyncedBranchArtifactRef,
  SyncedPullRequestArtifactRef,
  SyncedSessionPrRef,
} from "@repo/api/src/types/session-artifact-link";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import { VcsProviderKind } from "@repo/api/src/types/vcs-provider-kind";
import { GitHubInstallationStatus } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import type { AgentSessionUpsertTx } from "../records";
import {
  REPOSITORY_NAME_QUERY_CHUNK_SIZE,
  RepositoryIdentitySource,
  readLockedAuthorityRows,
  readLockedIdentityRows,
  type SessionAuthoritySourceRow,
  type SessionRepositoryAuthorityRow,
  type SessionRepositoryIdentityRow,
} from "./authority-source-queries";
import {
  collectBranchRefs,
  collectPullRequestRefs,
  isProseRepositoryMention,
} from "./ref-collection";

export type SessionBranchRepositoryAuthority = {
  repositoryId: string | null;
  providerRepositoryId?: string;
  identityConflict?: boolean;
  authorities: readonly NormalizedPersistedRepositoryDefaultAuthority[];
  identitySources: ReadonlySet<RepositoryIdentitySource>;
};

export type SessionBranchRepositoryAuthorityMap = Map<
  string,
  SessionBranchRepositoryAuthority
>;

export function resolveRepoIdsByFullName(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  prRefs: SyncedSessionPrRef[]
): Promise<Map<string, string>> {
  return resolveInstallationRepoIdsByFullName(
    tx,
    organizationId,
    prRefs.map((ref) => ref.repositoryFullName)
  );
}

async function resolveInstallationRepoIdsByFullName(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  repoFullNames: readonly string[]
): Promise<Map<string, string>> {
  const repoIdByFullName = new Map<string, string>();
  if (repoFullNames.length === 0) {
    return repoIdByFullName;
  }
  const names = [...new Set(repoFullNames)];
  const ambiguousNames = new Set<string>();
  for (const nameChunk of chunksOf(names, REPOSITORY_NAME_QUERY_CHUNK_SIZE)) {
    const repos = await tx.gitHubInstallationRepository.findMany({
      where: {
        removedAt: null,
        fullName: { in: nameChunk },
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      select: { id: true, fullName: true },
    });
    for (const repo of repos) {
      const existingId = repoIdByFullName.get(repo.fullName);
      if (existingId && existingId !== repo.id) {
        ambiguousNames.add(repo.fullName);
        repoIdByFullName.delete(repo.fullName);
      } else if (!ambiguousNames.has(repo.fullName)) {
        repoIdByFullName.set(repo.fullName, repo.id);
      }
    }
  }
  return repoIdByFullName;
}

export async function resolveSessionRepositoryIdentity(
  tx: Pick<AgentSessionUpsertTx, "$queryRaw">,
  organizationId: string,
  sessions: readonly SyncedAgentSession[]
): Promise<SessionRepositoryIdentityProbe> {
  const normalizedNames = collectNormalizedRepositoryNames(sessions);
  const identityOnlyNames = collectIdentityOnlyRepositoryNames(
    sessions,
    normalizedNames
  );
  const probedNames = new Set([...normalizedNames, ...identityOnlyNames]);
  if (probedNames.size === 0) {
    return { authorities: new Map(), probedNames };
  }
  const [authorities, identityRows] = await Promise.all([
    resolveRepositoryAuthorityByNames(tx, organizationId, normalizedNames),
    readLockedIdentityRows(tx, organizationId, identityOnlyNames),
  ]);
  mergeIdentityOnlyRows(authorities, identityRows);
  return { authorities, probedNames };
}

export async function resolveRepositoryAuthorityByNames(
  tx: Pick<AgentSessionUpsertTx, "$queryRaw">,
  organizationId: string,
  normalizedNames: readonly string[]
): Promise<SessionBranchRepositoryAuthorityMap> {
  if (normalizedNames.length === 0) {
    return new Map();
  }
  return reconcileAuthorityRows(
    await readLockedAuthorityRows(tx, organizationId, normalizedNames)
  );
}

function mergeIdentityOnlyRows(
  resolved: SessionBranchRepositoryAuthorityMap,
  identityRows: readonly SessionRepositoryIdentityRow[]
): void {
  for (const [normalizedFullName, rows] of groupIdentityRowsByName(
    identityRows
  )) {
    const existing = resolved.get(normalizedFullName);
    if (existing?.identityConflict) {
      continue;
    }
    let accumulated: SessionBranchRepositoryAuthority = existing ?? {
      repositoryId: null,
      authorities: [],
      identitySources: NO_IDENTITY_SOURCES,
    };
    let conflicted = false;
    for (const row of rows) {
      const providerRepositoryId = row.githubRepoId?.trim() || undefined;
      if (
        identityRowConflicts(
          accumulated,
          row.repositoryId,
          providerRepositoryId
        )
      ) {
        conflicted = true;
        break;
      }
      accumulated = {
        ...accumulated,
        repositoryId: accumulated.repositoryId ?? row.repositoryId,
        identitySources: withIdentitySource(
          accumulated.identitySources,
          row.source
        ),
        ...(providerRepositoryId && !accumulated.providerRepositoryId
          ? { providerRepositoryId }
          : {}),
      };
    }
    if (conflicted) {
      resolved.set(normalizedFullName, {
        repositoryId: null,
        identityConflict: true,
        authorities: [],
        identitySources: NO_IDENTITY_SOURCES,
      });
      continue;
    }
    resolved.set(normalizedFullName, {
      ...accumulated,
      ...foundRowIdentity(
        accumulated.repositoryId,
        accumulated.providerRepositoryId,
        accumulated.identitySources
      ),
    });
  }
}

function groupIdentityRowsByName(
  identityRows: readonly SessionRepositoryIdentityRow[]
): Map<string, SessionRepositoryIdentityRow[]> {
  const byName = new Map<string, SessionRepositoryIdentityRow[]>();
  for (const row of identityRows) {
    const normalizedFullName = normalizeRepoFullName(row.fullName);
    const bucket = byName.get(normalizedFullName);
    if (bucket) {
      bucket.push(row);
      continue;
    }
    byName.set(normalizedFullName, [row]);
  }
  return byName;
}

function foundRowIdentity(
  repositoryId: string | null,
  providerRepositoryId: string | undefined,
  identitySources: ReadonlySet<RepositoryIdentitySource>
): Pick<
  SessionBranchRepositoryAuthority,
  | "repositoryId"
  | "providerRepositoryId"
  | "identityConflict"
  | "identitySources"
> {
  if (repositoryId || providerRepositoryId) {
    return {
      repositoryId,
      ...(providerRepositoryId ? { providerRepositoryId } : {}),
      identitySources,
    };
  }
  return {
    repositoryId: null,
    identityConflict: true,
    identitySources: NO_IDENTITY_SOURCES,
  };
}

function identityRowConflicts(
  existing: SessionBranchRepositoryAuthority,
  repositoryId: string | null,
  providerRepositoryId: string | undefined
): boolean {
  return Boolean(
    (existing.repositoryId &&
      repositoryId &&
      existing.repositoryId !== repositoryId) ||
      (existing.providerRepositoryId &&
        providerRepositoryId &&
        existing.providerRepositoryId !== providerRepositoryId)
  );
}

function reconcileAuthorityRows(
  authorityRows: readonly SessionAuthoritySourceRow[]
): SessionBranchRepositoryAuthorityMap {
  const resolved: SessionBranchRepositoryAuthorityMap = new Map();
  const ambiguousIdentities = new Set<string>();
  for (const { repository, repositoryId, source } of authorityRows) {
    const normalizedFullName = normalizeRepoFullName(repository.fullName);
    const providerRepositoryId = repository.githubRepoId?.trim();
    if (!providerRepositoryId) {
      ambiguousIdentities.add(normalizedFullName);
    }
    const authority = normalizeSessionAuthority(
      repository,
      normalizedFullName,
      providerRepositoryId
    );
    const existing = resolved.get(normalizedFullName);
    if (
      authorityIdentityConflicts(existing, repositoryId, providerRepositoryId)
    ) {
      ambiguousIdentities.add(normalizedFullName);
    }
    const authorities = authority
      ? [...(existing?.authorities ?? []), authority]
      : (existing?.authorities ?? []);
    const identitySources = withIdentitySource(
      existing?.identitySources ?? NO_IDENTITY_SOURCES,
      source
    );
    const identityIsAmbiguous = ambiguousIdentities.has(normalizedFullName);
    resolved.set(normalizedFullName, {
      repositoryId: repositoryId ?? existing?.repositoryId ?? null,
      ...(identityIsAmbiguous || !providerRepositoryId
        ? {}
        : { providerRepositoryId }),
      ...(identityIsAmbiguous ? { identityConflict: true } : {}),
      authorities: identityIsAmbiguous ? [] : authorities,
      identitySources: identityIsAmbiguous
        ? NO_IDENTITY_SOURCES
        : identitySources,
    });
  }
  return resolved;
}

function normalizeSessionAuthority(
  repository: SessionRepositoryAuthorityRow,
  normalizedFullName: string,
  providerRepositoryId: string | undefined
): NormalizedPersistedRepositoryDefaultAuthority | undefined {
  if (!providerRepositoryId) {
    return undefined;
  }
  return normalizePersistedRepositoryDefaultAuthority(
    {
      provider: VcsProviderKind.GitHub,
      providerRepositoryId,
      fullName: normalizedFullName,
    },
    repository
  );
}

function authorityIdentityConflicts(
  existing: SessionBranchRepositoryAuthority | undefined,
  repositoryId: string | null,
  providerRepositoryId: string | undefined
): boolean {
  return Boolean(
    (existing?.providerRepositoryId &&
      existing.providerRepositoryId !== providerRepositoryId) ||
      (existing?.repositoryId &&
        repositoryId &&
        existing.repositoryId !== repositoryId)
  );
}

function collectNormalizedRepositoryNames(
  sessions: readonly SyncedAgentSession[]
): string[] {
  const repoFullNames = new Set<string>();
  for (const session of sessions) {
    for (const ref of collectBranchRefs(session.artifactRefs)) {
      repoFullNames.add(normalizeRepoFullName(ref.repositoryFullName));
    }
    for (const ref of collectPullRequestRefs(session.artifactRefs)) {
      repoFullNames.add(normalizeRepoFullName(ref.repositoryFullName));
    }
  }
  return [...repoFullNames];
}

function collectIdentityOnlyRepositoryNames(
  sessions: readonly SyncedAgentSession[],
  authorityNames: readonly string[]
): string[] {
  const authoritySet = new Set(authorityNames);
  const repoFullNames = new Set<string>();
  for (const session of sessions) {
    for (const ref of session.artifactRefs ?? []) {
      if (!isIdentityOnlyRef(ref)) {
        continue;
      }
      const normalizedFullName = normalizeRepoFullName(ref.repositoryFullName);
      if (!authoritySet.has(normalizedFullName)) {
        repoFullNames.add(normalizedFullName);
      }
    }
  }
  return [...repoFullNames];
}

function isIdentityOnlyRef(
  ref: SyncedArtifactRef
): ref is SyncedBranchArtifactRef | SyncedPullRequestArtifactRef {
  if (ref.kind === ArtifactRefTargetKind.PullRequest) {
    return true;
  }
  return (
    ref.kind === ArtifactRefTargetKind.Branch &&
    ref.monitoredActivityOnly === true
  );
}

export function collectObservableRepositoryNames(
  sessions: readonly SyncedAgentSession[],
  probe: SessionRepositoryIdentityProbe
): string[] {
  return collectObservationRepositoryNames(sessions).filter(
    (fullName) =>
      serverRepositoryIdentity(probe, fullName) ===
      ServerRepositoryIdentity.None
  );
}

function collectObservationRepositoryNames(
  sessions: readonly SyncedAgentSession[]
): string[] {
  const repoFullNames = new Set<string>();
  for (const session of sessions) {
    for (const ref of collectBranchRefs(session.artifactRefs)) {
      if (isProseRepositoryMention(ref)) {
        continue;
      }
      repoFullNames.add(normalizeRepoFullName(ref.repositoryFullName));
    }
    for (const ref of collectPullRequestRefs(session.artifactRefs)) {
      if (isProseRepositoryMention(ref)) {
        continue;
      }
      repoFullNames.add(normalizeRepoFullName(ref.repositoryFullName));
    }
  }
  return [...repoFullNames];
}

export type SessionRepositoryIdentityProbe = {
  authorities: SessionBranchRepositoryAuthorityMap;
  probedNames: ReadonlySet<string>;
};

export const ServerRepositoryIdentity = {
  Held: "held",
  None: "none",
  NotProbed: "not_probed",
} as const;
export type ServerRepositoryIdentity =
  (typeof ServerRepositoryIdentity)[keyof typeof ServerRepositoryIdentity];

export function serverRepositoryIdentity(
  probe: SessionRepositoryIdentityProbe,
  normalizedFullName: string
): ServerRepositoryIdentity {
  if (!probe.probedNames.has(normalizedFullName)) {
    return ServerRepositoryIdentity.NotProbed;
  }
  const authority = probe.authorities.get(normalizedFullName);
  return authority?.repositoryId ||
    authority?.providerRepositoryId ||
    authority?.identityConflict
    ? ServerRepositoryIdentity.Held
    : ServerRepositoryIdentity.None;
}

const NO_IDENTITY_SOURCES: ReadonlySet<RepositoryIdentitySource> = new Set();

function withIdentitySource(
  sources: ReadonlySet<RepositoryIdentitySource>,
  source: RepositoryIdentitySource
): ReadonlySet<RepositoryIdentitySource> {
  return sources.has(source) ? sources : new Set([...sources, source]);
}

export const ServerRepositoryFetchAuthority = {
  Held: "held",
  None: "none",
  NotProbed: "not_probed",
} as const;
export type ServerRepositoryFetchAuthority =
  (typeof ServerRepositoryFetchAuthority)[keyof typeof ServerRepositoryFetchAuthority];

const REPOSITORY_IDENTITY_SOURCE_CONFERS_FETCH_AUTHORITY: Record<
  RepositoryIdentitySource,
  boolean
> = {
  [RepositoryIdentitySource.Installation]: true,
  [RepositoryIdentitySource.Public]: true,
  [RepositoryIdentitySource.PullRequestHead]: false,
  [RepositoryIdentitySource.Observed]: false,
};

export function serverRepositoryFetchAuthority(
  probe: SessionRepositoryIdentityProbe,
  normalizedFullName: string
): ServerRepositoryFetchAuthority {
  if (!probe.probedNames.has(normalizedFullName)) {
    return ServerRepositoryFetchAuthority.NotProbed;
  }
  const authority = probe.authorities.get(normalizedFullName);
  for (const source of authority?.identitySources ?? NO_IDENTITY_SOURCES) {
    if (REPOSITORY_IDENTITY_SOURCE_CONFERS_FETCH_AUTHORITY[source]) {
      return ServerRepositoryFetchAuthority.Held;
    }
  }
  return ServerRepositoryFetchAuthority.None;
}
