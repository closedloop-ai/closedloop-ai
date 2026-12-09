import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import { ThreadSource } from "@repo/api/src/types/comment";
import type { PrismaClient } from "@repo/database";
import type { KnownThreadComment } from "@/app/artifacts/collaborators/direct-participation-service";
import type {
  BranchCommentEvidence,
  PagePlatformComment,
} from "./collaborator-projection";
import { readBranchCommentWindows } from "./comment-evidence-windows";
import { BRANCH_COMMENT_EVIDENCE_MAX_ROWS } from "./identity-evidence-limits";
import { readPullRequestCommentProof } from "./pull-request-comment-proof-sql";

type PageCommentEvidenceClient = Pick<
  PrismaClient,
  "$queryRaw" | "comment" | "gitHubCommentProjection"
>;

type PageCommentEvidenceBranch = {
  branchId: string;
  associatedPullRequestCount: number;
};

export const COMMENT_EVIDENCE_LIMIT = BRANCH_COMMENT_EVIDENCE_MAX_ROWS;

export const SESSION_COMMENT_ID_CHUNK_SIZE = 1000;

const PLATFORM_COMMENT_SELECT = {
  authorId: true,
  createdAt: true,
  id: true,
  thread: { select: { artifactId: true, id: true } },
} as const;

export async function readPageCommentEvidence(
  db: PageCommentEvidenceClient,
  organizationId: string,
  branches: readonly PageCommentEvidenceBranch[],
  sessionIdsByBranch: ReadonlyMap<string, ReadonlySet<string>>,
  preloadedSessionRows?: ReadonlyMap<string, readonly { authorId: string }[]>,
  completeBranchCommentsOut?: Map<string, KnownThreadComment[]>
): Promise<Map<string, BranchCommentEvidence>> {
  const branchIds = branches.map((branch) => branch.branchId);
  const branchIdsBySession = invertSessionIndex(sessionIdsByBranch);
  const sessionIds = [...branchIdsBySession.keys()];
  const pageCap = pageEvidenceCap(branchIds.length);
  const [branchRows, sessionEvidence, githubRows, proofIncomplete] =
    await Promise.all([
      db.comment.findMany({
        where: {
          deletedAt: null,
          thread: {
            organizationId,
            source: { in: [ThreadSource.Native, ThreadSource.Liveblocks] },
            artifactId: { in: [...branchIds] },
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: pageCap + 1,
        select: PLATFORM_COMMENT_SELECT,
      }),
      preloadedSessionRows
        ? { rows: [], truncated: false }
        : readSessionCommentRows(db, organizationId, sessionIds, pageCap),
      db.gitHubCommentProjection.findMany({
        where: {
          githubDeletedAt: null,
          comment: { deletedAt: null, thread: { organizationId } },
          threadProjection: {
            branchArtifactId: { in: [...branchIds] },
            deletedAt: null,
            pullRequestDetail: { organizationId },
          },
        },
        orderBy: [{ comment: { createdAt: "asc" } }, { commentId: "asc" }],
        take: pageCap + 1,
        select: {
          threadProjection: {
            select: {
              branchArtifactId: true,
              pullRequestDetailId: true,
              fetchResultReason: true,
            },
          },
          externalAuthor: {
            where: { organizationId },
            select: {
              providerUserId: true,
              providerLogin: true,
              displayName: true,
              avatarUrl: true,
              profileUrl: true,
              userId: true,
              providerDetail: true,
            },
          },
        },
      }),
      readPullRequestCommentProof(
        db,
        organizationId,
        branches
          .filter((branch) => branch.associatedPullRequestCount > 0)
          .map((branch) => branch.branchId)
      ),
    ]);
  const windows = await readBranchCommentWindows(db, {
    organizationId,
    branchIds,
    sessionIdsByBranch,
    limit: COMMENT_EVIDENCE_LIMIT,
    saturated: {
      branch: branchRows.length > pageCap,
      session: sessionEvidence.truncated,
      github: githubRows.length > pageCap,
    },
  });
  const branchCommentsByBranch =
    windows.branch ??
    groupByBranch(branchRows, (row) => [row.thread.artifactId]);
  if (completeBranchCommentsOut && branchRows.length <= pageCap) {
    fillCompleteBranchComments(
      completeBranchCommentsOut,
      branchIds,
      branchRows
    );
  }
  const sessionCommentsByBranch =
    preloadedSessionRows ??
    windows.session ??
    groupByBranch(
      sessionEvidence.rows,
      (row) => branchIdsBySession.get(row.thread.artifactId) ?? []
    );
  const githubByBranch =
    windows.github ??
    groupByBranch(githubRows, (row) => [row.threadProjection.branchArtifactId]);
  const evidenceByBranch = new Map<string, BranchCommentEvidence>();
  for (const branch of branches) {
    const branchId = branch.branchId;
    const branchComments = branchCommentsByBranch.get(branchId) ?? [];
    const sessionComments = sessionCommentsByBranch.get(branchId) ?? [];
    const githubComments = githubByBranch.get(branchId) ?? [];
    evidenceByBranch.set(branchId, {
      branchComments: branchComments.slice(0, COMMENT_EVIDENCE_LIMIT),
      sessionComments: sessionComments.slice(0, COMMENT_EVIDENCE_LIMIT),
      githubComments: githubComments.slice(0, COMMENT_EVIDENCE_LIMIT),
      branchCapped: branchComments.length > COMMENT_EVIDENCE_LIMIT,
      sessionCapped: sessionComments.length > COMMENT_EVIDENCE_LIMIT,
      githubCapped: githubComments.length > COMMENT_EVIDENCE_LIMIT,
      pullRequestAvailability: proofIncomplete.has(branchId)
        ? BranchIdentityAvailability.Incomplete
        : BranchIdentityAvailability.Complete,
    });
  }
  return evidenceByBranch;
}

async function readSessionCommentRows(
  db: PageCommentEvidenceClient,
  organizationId: string,
  sessionIds: readonly string[],
  pageCap: number
): Promise<{ rows: PagePlatformComment[]; truncated: boolean }> {
  const rows: PagePlatformComment[] = [];
  let truncated = false;
  for (
    let start = 0;
    start < sessionIds.length;
    start += SESSION_COMMENT_ID_CHUNK_SIZE
  ) {
    const remaining = pageCap + 1 - rows.length;
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    const idChunk = sessionIds.slice(
      start,
      start + SESSION_COMMENT_ID_CHUNK_SIZE
    );
    const chunkRows = await db.comment.findMany({
      where: {
        deletedAt: null,
        thread: {
          organizationId,
          source: { in: [ThreadSource.Native, ThreadSource.Liveblocks] },
          artifactId: { in: idChunk },
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: remaining,
      select: PLATFORM_COMMENT_SELECT,
    });
    truncated = truncated || chunkRows.length >= remaining;
    for (const row of chunkRows) {
      rows.push(row);
    }
  }
  sortByCommentOrder(rows);
  return { rows, truncated };
}

function sortByCommentOrder(rows: PagePlatformComment[]): void {
  rows.sort((left, right) => {
    const byCreatedAt = left.createdAt.getTime() - right.createdAt.getTime();
    if (byCreatedAt !== 0) {
      return byCreatedAt;
    }
    return left.id.localeCompare(right.id);
  });
}

function invertSessionIndex(
  sessionIdsByBranch: ReadonlyMap<string, ReadonlySet<string>>
): Map<string, string[]> {
  const branchIdsBySession = new Map<string, string[]>();
  for (const [branchId, sessionIds] of sessionIdsByBranch) {
    for (const sessionId of sessionIds) {
      const branches = branchIdsBySession.get(sessionId);
      if (branches) {
        branches.push(branchId);
      } else {
        branchIdsBySession.set(sessionId, [branchId]);
      }
    }
  }
  return branchIdsBySession;
}

function pageEvidenceCap(branchCount: number): number {
  return COMMENT_EVIDENCE_LIMIT * Math.max(1, branchCount);
}

export function groupByBranch<T>(
  rows: readonly T[],
  branchesOf: (row: T) => readonly string[]
): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    for (const branchId of branchesOf(row)) {
      const bucket = grouped.get(branchId);
      if (bucket) {
        bucket.push(row);
      } else {
        grouped.set(branchId, [row]);
      }
    }
  }
  return grouped;
}

function fillCompleteBranchComments(
  out: Map<string, KnownThreadComment[]>,
  branchIds: readonly string[],
  rows: readonly {
    authorId: string;
    thread: { artifactId: string; id: string };
  }[]
): void {
  for (const branchId of branchIds) {
    out.set(branchId, []);
  }
  for (const row of rows) {
    out
      .get(row.thread.artifactId)
      ?.push({ threadId: row.thread.id, authorId: row.authorId });
  }
}
