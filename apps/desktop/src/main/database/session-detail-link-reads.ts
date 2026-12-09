import {
  ArtifactRefTargetKind,
  MAX_SYNCED_ARTIFACT_REFS,
  type SyncedArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import type { BranchKeyRow } from "./branch-reads.js";
import {
  BRANCH_PUSH_METHOD_VALUES,
  BRANCH_WRITE_METHOD_VALUES,
} from "./db-constants.js";
import type { DbHostPrisma } from "./prisma-client.js";

export function readSessionBranchLinkKeys(
  prisma: DbHostPrisma,
  sessionId: string
): Promise<BranchKeyRow[]> {
  return prisma.client.sessionArtifactLink
    .findMany({
      where: {
        sessionId,
        method: { in: [...BRANCH_WRITE_METHOD_VALUES] },
        artifact: {
          kind: ArtifactRefTargetKind.Branch,
          branchName: { not: null },
        },
      },
      select: {
        artifact: {
          select: {
            repoFullName: true,
            branchName: true,
            firstPushedAt: true,
            artifactLinks: {
              where: { method: { in: [...BRANCH_PUSH_METHOD_VALUES] } },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
      orderBy: [{ observedAt: "desc" }],
    })
    .then((rows) => dedupeBranchKeys(rows));
}

function dedupeBranchKeys(
  rows: ReadonlyArray<{
    artifact: {
      repoFullName: string | null;
      branchName: string | null;
      firstPushedAt: string | null;
      artifactLinks: Array<{ id: string }>;
    };
  }>
): BranchKeyRow[] {
  const byKey = new Map<string, BranchKeyRow>();
  for (const row of rows) {
    const { branchName, repoFullName } = row.artifact;
    if (!branchName) {
      continue;
    }

    const dedupeKey = `${repoFullName ?? ""}\u0000${branchName}`;
    const candidate = {
      repoFullName: repoFullName ?? null,
      branchName,
      hasLocalPublication:
        row.artifact.firstPushedAt !== null ||
        row.artifact.artifactLinks.length > 0,
    };
    const current = byKey.get(dedupeKey);
    if (
      !current ||
      (current.hasLocalPublication !== true &&
        candidate.hasLocalPublication === true)
    ) {
      byKey.set(dedupeKey, candidate);
    }
  }
  return [...byKey.values()];
}

export const SESSION_DOCUMENT_LINK_SCAN_LIMIT = MAX_SYNCED_ARTIFACT_REFS;

/**
 * ISS-5617: ONE session's `closedloop_artifact` links, read on their own.
 *
 * Why this read exists at all. The detail's `linkedArtifacts` used to be folded
 * from `SyncedAgentSession.artifactRefs`, which the sync producer cut to 100
 * refs shared with branch and PR refs until ISS-14597. A session with 60
 * document refs and 50 branch/PR refs kept just 50 documents, and the detail
 * presented that capped set as the whole truth: the Properties row rendered
 * "+44" where the honest answer was "+54".
 *
 * Returns `SyncedArtifactRef`s rather than a bare count so the caller folds them
 * with the SAME `projectLocalLinkedArtifacts` it folds the served set with. A
 * `COUNT(*)` would have had to re-implement that fold's two rules in SQL — the
 * document-prefix gate and the identity-slug dedup (`FEA-1952` and `ISS-1952` are
 * one artifact) — and a re-implementation is exactly how a total drifts from the
 * list it counts.
 *
 * Ordered `createdAt asc`, the batch loader's leading key. That loader also
 * breaks `created_at` ties on `sal.id` (ISS-13180) and this read does not, so on
 * a tie the two can list refs, and cut the probe, in different orders; role
 * precedence keeps the strongest role, so roles agree either way.
 *
 * ISS-9863 (PRD-666, cap family TC-11): the scan is a probe, not a prefix
 * presented as the population. It asks for `SESSION_DOCUMENT_LINK_SCAN_LIMIT + 1`
 * rows; a full probe means the store holds MORE links than the ceiling, so
 * `truncated` is raised and the served `refs` are cut back to the ceiling. The
 * projection then serves that list but WITHHOLDS `linkedArtifactsTotal`, the
 * same honest degradation it already takes when no unbounded read exists — a
 * 501-link session must not render a "+N" folded from 500. A `COUNT` total is
 * still rejected for the reason above: it cannot apply the fold's dedup.
 */
export function readSessionDocumentArtifactRefs(
  prisma: DbHostPrisma,
  sessionId: string
): Promise<SessionDocumentArtifactRefsRead> {
  return prisma.client.sessionArtifactLink
    .findMany({
      where: {
        sessionId,
        artifact: {
          kind: ArtifactRefTargetKind.ClosedloopArtifact,
          slug: { not: null },
        },
      },
      select: {
        isPrimary: true,
        method: true,
        artifact: { select: { slug: true } },
      },
      orderBy: [{ createdAt: "asc" }],
      take: SESSION_DOCUMENT_LINK_SCAN_LIMIT + 1,
    })
    .then((rows) => {
      const truncated = rows.length > SESSION_DOCUMENT_LINK_SCAN_LIMIT;

      const served = truncated ? rows.slice(0, -1) : rows;
      return {
        refs: served.flatMap((row) => toDocumentArtifactRef(row)),
        truncated,
      };
    });
}

function toDocumentArtifactRef(row: {
  isPrimary: boolean;
  method: string;
  artifact: { slug: string | null };
}): SyncedArtifactRef[] {
  const slug = row.artifact.slug;
  if (!slug) {
    return [];
  }
  return [
    {
      kind: ArtifactRefTargetKind.ClosedloopArtifact,
      slug,
      isPrimary: row.isPrimary,
      method: row.method,
    },
  ];
}

export function createSessionDetailLinkReaders(prisma: DbHostPrisma): {
  loadSessionBranchLinkKeys: (sessionId: string) => Promise<BranchKeyRow[]>;
  loadSessionDocumentArtifactRefs: (
    sessionId: string
  ) => Promise<SessionDocumentArtifactRefsRead>;
} {
  return {
    loadSessionBranchLinkKeys: (sessionId: string) =>
      readSessionBranchLinkKeys(prisma, sessionId),
    loadSessionDocumentArtifactRefs: (sessionId: string) =>
      readSessionDocumentArtifactRefs(prisma, sessionId),
  };
}

export type SessionDocumentArtifactRefsRead = {
  refs: SyncedArtifactRef[];
  truncated: boolean;
};
