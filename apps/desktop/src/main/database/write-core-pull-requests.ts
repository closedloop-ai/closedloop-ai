import type { ArtifactRefRecord } from "../collectors/parsing/artifact-ref-record.js";
import { artifactLinkId } from "../collectors/parsing/artifact-ref-record.js";
import type { Harness, NormalizedSession } from "../collectors/types.js";
import {
  artifactIdFromIdentityKey,
  computeIdentityKey,
} from "../enrichment/identity-key.js";
import {
  type PullRequestPreservedFields,
  upsertPullRequest,
} from "../pull-requests/pr-store.js";
import {
  GitHubPrUrlRefusal,
  isRepoFullNamePastWireBound,
  maxIso,
  normalizeRepoFullName,
  numberFromUnknown,
  parseGitHubPrUrl,
  toCanonicalIso,
  validIso,
} from "./db-helpers.js";
import type { Prisma } from "./generated/client.js";
import { NORMALIZED_PR_LINK_METHOD } from "./pr-link-maintenance.js";

export async function persistNormalizedPullRequests(
  tx: Prisma.TransactionClient,
  session: NormalizedSession,
  harness: Harness,
  now: string,
  createdPrHeadBranches: ReadonlyMap<string, string | null>,
  pullRequestPreserved: ReadonlyMap<string, PullRequestPreservedFields>
): Promise<number> {
  const artifacts = session.artifacts;
  const prs = Array.isArray(artifacts?.prs) ? artifacts.prs : [];
  if (prs.length === 0) {
    return 0;
  }

  let captured = 0;
  const defaultRepo = normalizeRepoFullName(artifacts?.repo);
  const rawExternalObservedAt = maxIso(
    validIso(session.startedAt),
    validIso(session.endedAt)
  );
  const externalObservedAt =
    rawExternalObservedAt === null
      ? null
      : toCanonicalIso(rawExternalObservedAt);
  const observedAt = externalObservedAt ?? now;
  for (const pr of prs) {
    const identity = resolvePrIdentity(pr, defaultRepo);
    if (identity === null) {
      continue;
    }
    const { prNumber, repoFullName } = identity;
    const prUrl =
      pr.url ?? `https://github.com/${repoFullName}/pull/${prNumber}`;
    const headBranch =
      createdPrHeadBranches.get(`${repoFullName}#${prNumber}`) ?? null;
    await upsertPullRequest(
      tx,
      {
        externalSessionId: session.sessionId,
        harness,
        prUrl,
        prNumber,
        repoFullName,
        branchName: headBranch,
        observedAt: externalObservedAt,
      },
      now,
      pullRequestPreserved
    );

    const identityKey = computeIdentityKey({
      kind: "pull_request",
      repoFullName,
      prNumber,
    });
    const artifactId = artifactIdFromIdentityKey(identityKey);
    const existingArtifact = await tx.artifact.findUnique({
      where: { identityKey },
      select: { id: true },
    });
    const wasInserted = existingArtifact === null;
    const artifactRows = await tx.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO artifacts
         (id, identity_key, kind, repo_full_name, pr_number, branch_name,
          title, harness, url, observed_at, created_at, last_seen_at)
       VALUES ($1,$2,'pull_request',$3,$4,$5,$6,$7,$8,$9,$9,$9)
       ON CONFLICT(identity_key) DO UPDATE SET
         last_seen_at = EXCLUDED.last_seen_at,
         -- An incoming created-PR head is exact command/output evidence, so it
         -- supersedes a stored value that may predate the CWD-fallback removal.
         -- Referenced PRs still pass NULL and preserve the stored observation.
         branch_name = COALESCE(EXCLUDED.branch_name, artifacts.branch_name),
         title = COALESCE(artifacts.title, EXCLUDED.title),
         harness = COALESCE(artifacts.harness, EXCLUDED.harness),
         url = COALESCE(artifacts.url, EXCLUDED.url),
         observed_at = COALESCE(artifacts.observed_at, EXCLUDED.observed_at)
       RETURNING id`,
      artifactId,
      identityKey,
      repoFullName,
      prNumber,
      headBranch,
      null,
      harness,
      prUrl,
      observedAt
    );
    const resolvedArtifactId = artifactRows[0]?.id ?? artifactId;
    const linkId = artifactLinkId(
      session.sessionId,
      "pull_request",
      `${repoFullName}#${prNumber}`,
      "referenced"
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO session_artifact_links
         (id, session_id, artifact_id, relation, method, evidence, is_primary,
          status, extractor_version, observed_at, created_at)
       SELECT $1,$2,$3,'referenced','${NORMALIZED_PR_LINK_METHOD}','{}',0,'candidate',1,$4,$4
       WHERE NOT EXISTS (
         SELECT 1 FROM session_artifact_links
         WHERE session_id = $2 AND artifact_id = $3
       )
       ON CONFLICT(session_id, artifact_id, relation) DO NOTHING`,
      linkId,
      session.sessionId,
      resolvedArtifactId,
      observedAt
    );
    if (wasInserted) {
      captured++;
    }
  }
  return captured;
}

export function collectCreatedPullRequestHeadBranches(
  refs: readonly ArtifactRefRecord[]
): Map<string, string | null> {
  const heads = new Map<string, string | null>();
  for (const ref of refs) {
    if (
      ref.monitoredActivityOnly ||
      ref.targetKind !== "pull_request" ||
      ref.relation !== "created" ||
      !ref.repoFullName ||
      ref.prNumber == null
    ) {
      continue;
    }
    const key = `${ref.repoFullName}#${ref.prNumber}`;
    const branch = ref.branchName ?? null;
    if (!heads.has(key) || (branch && !heads.get(key))) {
      heads.set(key, branch);
    }
  }
  return heads;
}

function resolvePrIdentity(
  pr: { number?: unknown; repo?: unknown; url?: unknown },
  defaultRepo: string | null
): { prNumber: number; repoFullName: string } | null {
  const fromUrl = typeof pr.url === "string" ? parseGitHubPrUrl(pr.url) : null;
  if (
    fromUrl?.ok === false &&
    fromUrl.refusal === GitHubPrUrlRefusal.RepoPastWireBound
  ) {
    return null;
  }
  if (isRepoFullNamePastWireBound(pr.repo)) {
    return null;
  }
  const parsed = fromUrl?.ok === true ? fromUrl : null;
  const prNumber = parsed?.number ?? numberFromUnknown(pr.number);
  const repoFullName =
    parsed?.repoFullName ?? normalizeRepoFullName(pr.repo) ?? defaultRepo;
  return prNumber && repoFullName ? { prNumber, repoFullName } : null;
}
