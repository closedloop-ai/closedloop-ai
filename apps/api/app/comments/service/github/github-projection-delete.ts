import { ThreadSource } from "@repo/database";
import {
  type GitHubFetchProvenance,
  gitHubFetchProvenanceData,
} from "@/lib/github-fetch-provenance";
import type {
  GitHubProjectionDb,
  SoftDeletedGitHubCommentRows,
  SoftDeleteGitHubCommentByRemoteIdInput,
  SoftDeleteGitHubCommentProjectionInput,
} from "./github-projection-contract";
import {
  requireRemoteCommentId,
  scopedThreadProjectionWhere,
} from "./github-projection-identity";
import { softDeleteGitHubThreadProjection } from "./github-projection-thread-write";

export async function softDeleteAbsentGitHubComments(
  tx: GitHubProjectionDb,
  input: SoftDeleteGitHubCommentProjectionInput,
  lockComments: (githubCommentIds: string[]) => Promise<void>
): Promise<SoftDeletedGitHubCommentRows> {
  const liveIds = new Set(
    [...input.liveGithubCommentIds].map((id) => requireRemoteCommentId(id))
  );
  const listedAtSecond = wholeSecond(input.listedAt);

  const staleComments = await tx.gitHubCommentProjection.findMany({
    where: {
      githubCommentId:
        liveIds.size > 0 ? { notIn: [...liveIds], not: null } : { not: null },
      githubDeletedAt: null,
      OR: [
        { githubUpdatedAt: null },
        { githubUpdatedAt: { lt: listedAtSecond } },
      ],
      threadProjection: {
        ...scopedThreadProjectionWhere(input),
        threadKind: input.threadKind,
      },
      comment: {
        deletedAt: null,
        createdAt: { lt: listedAtSecond },
        updatedAt: { lt: input.listedAt },
        thread: {
          organizationId: input.organizationId,
          artifactId: input.branchArtifactId,
          source: ThreadSource.GITHUB,
        },
      },
    },
    select: { commentId: true, threadId: true, githubCommentId: true },
    take: Math.max(1, input.maxComments),
  });
  if (staleComments.length === 0) {
    return { commentIds: [], threadIds: [], deletedThreadCount: 0 };
  }

  await lockComments(
    staleComments.flatMap((row) =>
      row.githubCommentId ? [row.githubCommentId] : []
    )
  );
  const deleted = await tx.gitHubCommentProjection.updateManyAndReturn({
    where: {
      commentId: { in: staleComments.map((row) => row.commentId) },
      githubDeletedAt: null,
      OR: [
        { githubUpdatedAt: null },
        { githubUpdatedAt: { lt: listedAtSecond } },
      ],
      comment: { updatedAt: { lt: input.listedAt } },
    },
    data: {
      githubDeletedAt: input.deletedAt,
      ...gitHubFetchProvenanceData(input.fetchProvenance),
    },
    select: { commentId: true },
  });
  const deletedIds = new Set(deleted.map((row) => row.commentId));
  const deletedRows = staleComments.filter((row) =>
    deletedIds.has(row.commentId)
  );
  for (const row of deletedRows) {
    await tx.comment.update({
      where: { id: row.commentId },
      data: { deletedAt: input.deletedAt },
      select: { id: true },
    });
  }

  const threadIds = [...new Set(deletedRows.map((row) => row.threadId))];
  const deletedThreadCount = await softDeleteEmptiedThreads(
    tx,
    threadIds,
    input
  );
  return {
    commentIds: deletedRows.map((row) => row.commentId),
    threadIds,
    deletedThreadCount,
  };
}

export async function softDeleteGitHubCommentRowsByRemoteId(
  tx: GitHubProjectionDb,
  input: SoftDeleteGitHubCommentByRemoteIdInput
): Promise<SoftDeletedGitHubCommentRows> {
  const githubCommentId = requireRemoteCommentId(input.githubCommentId);
  const scopedThreadWhere = scopedThreadProjectionWhere(input);
  const rows = await tx.gitHubCommentProjection.findMany({
    where: {
      githubCommentId,
      githubDeletedAt: null,
      comment: { deletedAt: null },
      threadProjection: {
        ...scopedThreadWhere,
        threadKind: input.threadKind,
      },
    },
    select: { commentId: true, threadId: true },
  });

  await softDeleteCommentRows(tx, rows, input);

  const affectedThreadIds = [...new Set(rows.map((row) => row.threadId))];
  const deletedThreadCount = await softDeleteEmptiedThreads(
    tx,
    affectedThreadIds,
    input
  );

  return {
    commentIds: rows.map((row) => row.commentId),
    threadIds: affectedThreadIds,
    deletedThreadCount,
  };
}

async function softDeleteCommentRows(
  tx: GitHubProjectionDb,
  rows: readonly { commentId: string }[],
  input: Pick<
    SoftDeleteGitHubCommentProjectionInput,
    "deletedAt" | "fetchProvenance"
  >
): Promise<void> {
  for (const row of rows) {
    await tx.gitHubCommentProjection.update({
      where: { commentId: row.commentId },
      data: {
        githubDeletedAt: input.deletedAt,
        ...gitHubFetchProvenanceData(input.fetchProvenance),
      },
      select: { commentId: true },
    });
    await tx.comment.update({
      where: { id: row.commentId },
      data: { deletedAt: input.deletedAt },
      select: { id: true },
    });
  }
}

async function findThreadIdsWithLiveComments(
  tx: GitHubProjectionDb,
  threadIds: readonly string[]
): Promise<Set<string>> {
  if (threadIds.length === 0) {
    return new Set();
  }
  const rows = await tx.gitHubCommentProjection.findMany({
    where: {
      threadId: { in: [...threadIds] },
      githubDeletedAt: null,
      comment: { deletedAt: null },
    },
    select: { threadId: true },
    distinct: ["threadId"],
  });
  return new Set(rows.map((row) => row.threadId));
}

async function softDeleteEmptiedThreads(
  tx: GitHubProjectionDb,
  threadIds: readonly string[],
  input: { deletedAt: Date; fetchProvenance?: GitHubFetchProvenance }
): Promise<number> {
  const threadIdsWithLiveComments = await findThreadIdsWithLiveComments(
    tx,
    threadIds
  );
  let deletedThreadCount = 0;
  for (const threadId of threadIds) {
    if (threadIdsWithLiveComments.has(threadId)) {
      continue;
    }
    await softDeleteGitHubThreadProjection(tx, threadId, input);
    deletedThreadCount += 1;
  }
  return deletedThreadCount;
}

function wholeSecond(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000);
}
