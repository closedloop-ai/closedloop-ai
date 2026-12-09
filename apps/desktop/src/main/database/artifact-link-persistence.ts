import { REPOSITORY_FULL_NAME_MAX_LENGTH } from "@repo/api/src/types/session-artifact-link";
import {
  type ArtifactRefRecord,
  artifactLinkId,
  canonicalKeyForRef,
} from "../collectors/parsing/artifact-ref-record.js";
import {
  type ArtifactKind,
  artifactIdFromIdentityKey,
  computeIdentityKey,
} from "../enrichment/identity-key.js";
import { propagateBranchPrLinks } from "./branch-pr-attribution.js";
import { BRANCH_PUSH_METHOD_VALUES } from "./db-constants.js";
import {
  isRepoFullNamePastWireBound,
  normalizeRepoFullName,
} from "./db-helpers.js";
import type { Prisma } from "./generated/client.js";
import {
  buildValuesTuples,
  chunkRowsByParamCap,
  sqlValuesTuple,
} from "./sql-values-tuples.js";

const BRANCH_PUSH_METHODS: ReadonlySet<string> = new Set(
  BRANCH_PUSH_METHOD_VALUES
);

const GIT_DIR_SUFFIX_RE = /\/\.git\/?$/;
const WORKTREE_SUFFIX_RE =
  /^(.+)[-_](?:fea|feat|fix|pr|pln|prd|wg-review|AI)[-_].+$/i;

export async function persistArtifactLinks(
  tx: Prisma.TransactionClient,
  sessionId: string,
  refs: ArtifactRefRecord[],
  now: string,
  log: (message: string) => void,
  repoResolver?: RepoResolver
): Promise<{
  captured: number;
  droppedUnresolvedBareRepo: boolean;
  droppedPastWireBound: number;
}> {
  const resolver = repoResolver ?? (await buildRepoResolver(tx));

  const persistableRefs: ArtifactRefRecord[] = [];
  let droppedPastWireBound = 0;
  for (const ref of refs) {
    if (isRepoFullNamePastWireBound(ref.repoFullName)) {
      droppedPastWireBound += 1;
      log(
        `sqlite persistArtifactLinks: dropped ${ref.targetKind} ref for session ${sessionId} — repo_full_name is ${String(ref.repoFullName).trim().length} chars, past the ${REPOSITORY_FULL_NAME_MAX_LENGTH}-char wire bound`
      );
      continue;
    }
    persistableRefs.push(ref);
  }

  const prepared = persistableRefs.map((ref) =>
    prepareArtifactRefRow(ref, resolver, sessionId, now)
  );

  const droppedUnresolvedBareRepo = prepared.some((p) => p.droppedBareRepo);

  let captured: number;
  try {
    captured = await persistArtifactRefsBatched(tx, prepared, sessionId);
  } catch (error) {
    log(
      `sqlite persistArtifactLinks: batched upsert failed for session ${sessionId}, falling back to per-ref: ${error instanceof Error ? error.message : String(error)}`
    );
    captured = await persistArtifactRefsRowByRow(tx, prepared, sessionId, log);
  }

  await propagateBranchPrLinks(tx, sessionId, now);

  return { captured, droppedUnresolvedBareRepo, droppedPastWireBound };
}

const ARTIFACT_UPSERT_COLUMNS =
  "(id, identity_key, kind, repo_full_name, git_dir, sha, branch_name, pr_number, slug, url, title, committed_at, created_at, last_seen_at)";
const ARTIFACT_UPSERT_CONFLICT = `ON CONFLICT(id) DO UPDATE SET
     last_seen_at = EXCLUDED.last_seen_at,
     repo_full_name = COALESCE(artifacts.repo_full_name, EXCLUDED.repo_full_name),
     git_dir = COALESCE(artifacts.git_dir, EXCLUDED.git_dir),
     url = COALESCE(artifacts.url, EXCLUDED.url),
     branch_name = COALESCE(artifacts.branch_name, EXCLUDED.branch_name),
     sha = COALESCE(artifacts.sha, EXCLUDED.sha),
     -- PRD-486: first non-null wins; the per-commit LOC enrichment may later
     -- overwrite committed_at with the exact git committer date directly.
     title = COALESCE(artifacts.title, EXCLUDED.title),
     committed_at = COALESCE(artifacts.committed_at, EXCLUDED.committed_at)
   WHERE artifacts.identity_key = EXCLUDED.identity_key`;
const LINK_UPSERT_COLUMNS =
  "(id, session_id, artifact_id, relation, method, evidence, is_primary, status, extractor_version, observed_at, created_at)";
const LINK_UPSERT_CONFLICT = `ON CONFLICT(session_id, artifact_id, relation) DO UPDATE SET
     method = EXCLUDED.method,
     evidence = EXCLUDED.evidence,
     status = EXCLUDED.status,
     observed_at = EXCLUDED.observed_at,
     extractor_version = EXCLUDED.extractor_version`;

type PreparedArtifactRef = {
  identityKey: string;
  artifactId: string;
  linkId: string;
  artifactValues: unknown[];
  linkValues: unknown[];
  ref: ArtifactRefRecord;
  droppedBareRepo: boolean;
};

function resolveRefRepo(
  ref: Pick<ArtifactRefRecord, "repoFullName">,
  repoResolver: RepoResolver
): { repoFullName: string | null; gitDir: string | null } {
  const resolved = repoResolver(ref.repoFullName ?? null);
  return {
    repoFullName:
      resolved?.repoFullName ?? normalizeRepoFullName(ref.repoFullName),
    gitDir: resolved?.gitDir ?? null,
  };
}

function prepareArtifactRefRow(
  ref: ArtifactRefRecord,
  repoResolver: RepoResolver,
  sessionId: string,
  now: string
): PreparedArtifactRef {
  const { repoFullName: resolvedRepoFullName, gitDir: resolvedGitDir } =
    resolveRefRepo(ref, repoResolver);
  const droppedBareRepo =
    ref.repoFullName != null && resolvedRepoFullName === null;

  const identityKey = computeIdentityKey({
    kind: ref.targetKind as ArtifactKind,
    repoFullName: resolvedRepoFullName,
    gitDir: resolvedGitDir,
    sha: ref.sha ?? null,
    branchName: ref.branchName ?? null,
    prNumber: ref.prNumber ?? null,
    slug: ref.slug ?? ref.storyId ?? null,
    deploymentUrl: ref.deploymentUrl ?? null,
  });
  const artifactId = artifactIdFromIdentityKey(identityKey);
  const linkId = artifactLinkId(
    sessionId,
    ref.targetKind,
    canonicalKeyForRef(ref),
    ref.relation
  );

  return {
    identityKey,
    artifactId,
    linkId,
    artifactValues: [
      artifactId,
      identityKey,
      ref.targetKind,
      resolvedRepoFullName,
      resolvedGitDir,
      ref.sha ?? null,
      ref.branchName ?? null,
      ref.prNumber ?? null,
      // ISS-14805: a story ref stores its component id in `slug` and its build
      // base in `url`; every `closedloop_artifact` read filters on kind.
      ref.slug ?? ref.storyId ?? null,
      ref.prUrl ?? ref.deploymentUrl ?? null,
      ref.message ?? null,
      ref.committedAt ?? null,
      now,
      now,
    ],
    linkValues: [
      linkId,
      sessionId,
      artifactId,
      ref.relation,
      ref.method,
      ref.evidence,
      ref.isPrimary,
      "candidate",
      ref.extractorVersion,
      ref.observedAt,
      now,
    ],
    ref,
    droppedBareRepo,
  };
}

async function applyPersistedRefSideEffects(
  tx: Prisma.TransactionClient,
  ref: ArtifactRefRecord,
  artifactId: string,
  sessionId: string
): Promise<void> {
  if (
    ref.targetKind === "branch" &&
    BRANCH_PUSH_METHODS.has(ref.method) &&
    ref.observedAt
  ) {
    await tx.$executeRawUnsafe(
      `UPDATE artifacts
         SET first_pushed_at = MIN(COALESCE(first_pushed_at, $2), $2),
             push_source = COALESCE(push_source, 'session')
       WHERE id = $1`,
      artifactId,
      ref.observedAt
    );
  }
  if (
    ref.targetKind === "pull_request" &&
    ref.relation === "created" &&
    ref.prUrl &&
    ref.branchName
  ) {
    await tx.$executeRawUnsafe(
      `UPDATE pull_requests
          SET branch_name = $3
        WHERE session_id = $1 AND pr_url = $2 AND branch_name IS NULL`,
      sessionId,
      ref.prUrl,
      ref.branchName
    );
  }
  if (
    ref.targetKind === "pull_request" &&
    ref.relation === "created" &&
    ref.baseRef
  ) {
    await tx.$executeRawUnsafe(
      `UPDATE artifacts
          SET base_ref = $2
        WHERE id = $1 AND base_ref IS NULL`,
      artifactId,
      ref.baseRef
    );
  }
}

const ARTIFACT_UPSERT_COLUMN_COUNT = 14;
const LINK_UPSERT_COLUMN_COUNT = 11;
const ARTIFACT_COALESCE_VALUE_INDICES = [3, 4, 5, 6, 9, 10, 11];

async function persistArtifactRefsBatched(
  tx: Prisma.TransactionClient,
  prepared: PreparedArtifactRef[],
  sessionId: string
): Promise<number> {
  if (prepared.length === 0) {
    return 0;
  }

  const artifactRowsById = new Map<string, unknown[]>();
  for (const row of prepared) {
    const existing = artifactRowsById.get(row.artifactId);
    if (existing) {
      for (const i of ARTIFACT_COALESCE_VALUE_INDICES) {
        if (existing[i] === null && row.artifactValues[i] !== null) {
          existing[i] = row.artifactValues[i];
        }
      }
    } else {
      artifactRowsById.set(row.artifactId, [...row.artifactValues]);
    }
  }

  const persistedArtifactIds = new Set<string>();
  for (const chunk of chunkRowsByParamCap(
    [...artifactRowsById.values()],
    ARTIFACT_UPSERT_COLUMN_COUNT
  )) {
    const { tuples, params } = buildValuesTuples(chunk);
    const artifactRows = await tx.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO artifacts
         ${ARTIFACT_UPSERT_COLUMNS}
       VALUES ${tuples.join(", ")}
       ${ARTIFACT_UPSERT_CONFLICT}
       RETURNING id`,
      ...params
    );
    for (const artifact of artifactRows) {
      persistedArtifactIds.add(artifact.id);
    }
  }

  const linkable = prepared.filter((row) =>
    persistedArtifactIds.has(row.artifactId)
  );
  if (linkable.length === 0) {
    return 0;
  }

  const linkRowsById = new Map<string, unknown[]>();
  for (const row of linkable) {
    linkRowsById.set(row.linkId, row.linkValues);
  }
  for (const chunk of chunkRowsByParamCap(
    [...linkRowsById.values()],
    LINK_UPSERT_COLUMN_COUNT
  )) {
    const { tuples, params } = buildValuesTuples(chunk);
    await tx.$executeRawUnsafe(
      `INSERT INTO session_artifact_links
         ${LINK_UPSERT_COLUMNS}
       VALUES ${tuples.join(", ")}
       ${LINK_UPSERT_CONFLICT}`,
      ...params
    );
  }

  for (const row of linkable) {
    await applyPersistedRefSideEffects(tx, row.ref, row.artifactId, sessionId);
  }

  return linkable.length;
}

async function persistArtifactRefsRowByRow(
  tx: Prisma.TransactionClient,
  prepared: PreparedArtifactRef[],
  sessionId: string,
  log: (message: string) => void
): Promise<number> {
  let captured = 0;
  for (const row of prepared) {
    try {
      const artifactRows = await tx.$queryRawUnsafe<{ id: string }[]>(
        `INSERT INTO artifacts
           ${ARTIFACT_UPSERT_COLUMNS}
         VALUES ${sqlValuesTuple(0, row.artifactValues.length)}
         ${ARTIFACT_UPSERT_CONFLICT}
         RETURNING id`,
        ...row.artifactValues
      );
      requireArtifactUpsertId(
        artifactRows[0]?.id,
        row.artifactId,
        row.identityKey
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO session_artifact_links
           ${LINK_UPSERT_COLUMNS}
         VALUES ${sqlValuesTuple(0, row.linkValues.length)}
         ${LINK_UPSERT_CONFLICT}`,
        ...row.linkValues
      );
      await applyPersistedRefSideEffects(
        tx,
        row.ref,
        row.artifactId,
        sessionId
      );
      captured++;
    } catch (error) {
      log(
        `sqlite persistArtifactLinks: dropped artifact ref for session ${sessionId} (artifact ${row.artifactId}, kind ${row.ref.targetKind}): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  return captured;
}

function requireArtifactUpsertId(
  returnedId: string | undefined,
  candidateId: string,
  identityKey: string
): string {
  if (returnedId) {
    return returnedId;
  }
  throw new Error(`artifact id collision for ${candidateId} (${identityKey})`);
}

type ResolvedRepo = { repoFullName: string; gitDir: string };

export type RepoResolver = (bareOrFull: string | null) => ResolvedRepo | null;

type RepoResolverSource = Pick<Prisma.TransactionClient, "$queryRawUnsafe">;

export async function buildRepoResolver(
  source: RepoResolverSource
): Promise<RepoResolver> {
  const rows = await source.$queryRawUnsafe<
    {
      repo_full_name: string;
      git_dir: string;
    }[]
  >(
    "SELECT repo_full_name, git_dir FROM repos WHERE repo_full_name IS NOT NULL AND git_dir != ''"
  );

  const byFull = new Map<string, ResolvedRepo>();
  const byBare = new Map<string, ResolvedRepo>();
  for (const row of rows) {
    const entry: ResolvedRepo = {
      repoFullName: row.repo_full_name,
      gitDir: row.git_dir,
    };
    byFull.set(row.repo_full_name, entry);
    const dirName = row.git_dir
      .replace(GIT_DIR_SUFFIX_RE, "")
      .split("/")
      .at(-1);
    if (dirName) {
      byBare.set(dirName, entry);
    }
  }

  return (bareOrFull: string | null): ResolvedRepo | null => {
    if (!bareOrFull) {
      return null;
    }
    if (bareOrFull.includes("/")) {
      return byFull.get(bareOrFull) ?? null;
    }
    if (byBare.has(bareOrFull)) {
      return byBare.get(bareOrFull)!;
    }
    const suffixMatch = bareOrFull.match(WORKTREE_SUFFIX_RE);
    if (suffixMatch?.[1] && byBare.has(suffixMatch[1])) {
      return byBare.get(suffixMatch[1])!;
    }
    return null;
  };
}
