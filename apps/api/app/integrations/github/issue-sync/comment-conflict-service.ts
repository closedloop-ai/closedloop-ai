import {
  GitHubIssueSyncState,
  GitHubSyncConflictChoice,
  type GitHubSyncConflictResolution,
  GitHubSyncSubjectKind,
} from "@repo/api/src/types/github-issue-sync";
import { type GitHubSyncRequest, Prisma, withDb } from "@repo/database";
import { stripIssuePublicationFooter } from "@repo/github/issue-publication-body";
import pLimit from "p-limit";
import { applyRemoteIssueCommentConflict } from "@/app/comments/service/github/issue-comment-projection";
import { parseJsonObject } from "@/lib/json-schema";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";
import { claimLeaseFence, holdClaim } from "./claim-fence";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

export class GitHubIssueCommentConflict extends Error {
  readonly remoteBody: string;
  readonly deleted: boolean;
  constructor(remoteBody: string, deleted = false) {
    super("comment_conflict");
    this.remoteBody = remoteBody;
    this.deleted = deleted;
  }
}
export const githubIssueCommentConflictService = {
  async record(
    claim: GitHubSyncRequest,
    commentId: string,
    artifactId: string,
    local: { body: string; deleted: boolean },
    remote: { body: string; deleted: boolean }
  ) {
    await withDb.tx(async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-conflict:${claim.organizationId}:${GitHubSyncSubjectKind.Issue}:${artifactId}`}, 0::bigint))`;
      if (!(await holdClaim(db, claim, claimLeaseFence))) {
        return;
      }
      const issue = await db.gitHubIssueMirror.findFirst({
        where: { organizationId: claim.organizationId, artifactId },
        select: { id: true, conflict: true },
      });
      if (!issue) {
        return;
      }
      await db.gitHubIssueMirror.updateMany({
        where: { id: issue.id, organizationId: claim.organizationId },
        data: {
          state: GitHubIssueSyncState.Conflict,
          conflict: {
            ...(parseJsonObject(issue.conflict) ?? {}),
            [`comment:${commentId}`]: { local, remote },
          },
        },
      });
      await db.gitHubIssueCommentMirror.updateMany({
        where: {
          organizationId: claim.organizationId,
          commentId,
          issueMirrorId: issue.id,
        },
        data: { state: GitHubIssueSyncState.Conflict },
      });
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.CommentConflict,
        300
      );
    });
  },
  resolveQueuedConflicts(
    organizationId: string,
    _resolverId: string,
    artifactId: string,
    choices: GitHubSyncConflictResolution["choices"]
  ) {
    return withDb.tx(async (db) => {
      const issue = await db.gitHubIssueMirror.findFirst({
        where: { organizationId, artifactId },
        select: { id: true, conflict: true },
      });
      if (!issue) {
        return false;
      }
      const conflicts = parseJsonObject(issue.conflict) ?? {};
      const selected = Object.entries(choices).filter(([key]) =>
        key.startsWith("comment:")
      );
      await readInIdChunks(
        selected.map(([key]) => key.slice("comment:".length)).sort(),
        (ids) =>
          db.$queryRaw<{ id: string }[]>(
            Prisma.sql`SELECT c.id FROM comments c JOIN comment_threads t ON t.id=c.thread_id WHERE c.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) AND t.organization_id=${organizationId}::uuid AND t.artifact_id=${artifactId}::uuid ORDER BY c.id FOR UPDATE OF c`
          ),
        pLimit(1)
      );
      for (const [key, choice] of selected) {
        if (
          !(await currentCommentChoice(
            db,
            organizationId,
            key,
            conflicts[key],
            choice
          ))
        ) {
          return false;
        }
      }
      for (const [key, choice] of selected) {
        await resolveOneComment(
          db,
          organizationId,
          artifactId,
          issue.id,
          key,
          conflicts[key],
          choice
        );
      }
      return true;
    });
  },
  preservePendingSourceEdit(
    organizationId: string,
    artifactId: string,
    commentId: string,
    remoteBody: string,
    deleted: boolean
  ) {
    return withDb(async (db) => {
      const pending = await db.gitHubSyncRequest.findFirst({
        where: {
          organizationId,
          kind: GitHubSyncWorkKind.PublishComment,
          payload: { path: ["commentId"], equals: commentId },
        },
        orderBy: { createdAt: "desc" },
      });
      const input = parseJsonObject(pending?.payload);
      if (!pending || typeof input?.body !== "string") {
        return false;
      }
      const mapping = await db.gitHubIssueCommentMirror.findFirst({
        where: { organizationId, commentId },
        select: { source: true },
      });
      const source = parseJsonObject(mapping?.source) ?? {};
      const baseline = source.publishedBody ?? source.body;
      if (
        typeof baseline !== "string" ||
        (baseline === remoteBody && !deleted)
      ) {
        return false;
      }
      const native = stripIssuePublicationFooter(
        remoteBody,
        `<!-- closedloop-comment:${organizationId}:${commentId} -->`
      );
      if (native === input.body && deleted === (input.operation === "delete")) {
        return false;
      }
      await this.record(
        pending,
        commentId,
        artifactId,
        { body: input.body, deleted: input.operation === "delete" },
        { body: remoteBody, deleted }
      );
      return true;
    });
  },
};

async function resolveOneComment(
  db: Prisma.TransactionClient,
  organizationId: string,
  artifactId: string,
  issueMirrorId: string,
  key: string,
  rawPair: unknown,
  choice: GitHubSyncConflictResolution["choices"][string]
) {
  const commentId = key.slice("comment:".length);
  const pair = parseJsonObject(rawPair);
  const remote = parseJsonObject(pair?.remote);
  if (
    !remote ||
    typeof remote.body !== "string" ||
    typeof remote.deleted !== "boolean"
  ) {
    throw new Error("Invalid stored comment conflict");
  }
  const mapping = await db.gitHubIssueCommentMirror.findFirst({
    where: { organizationId, commentId, issueMirrorId },
    include: { comment: true },
  });
  if (!mapping) {
    throw new Error("Comment conflict target unavailable");
  }
  const source = parseJsonObject(mapping.source) ?? {};
  const state =
    choice === GitHubSyncConflictChoice.Local
      ? GitHubIssueSyncState.Pending
      : GitHubIssueSyncState.Current;
  await db.gitHubIssueCommentMirror.updateMany({
    where: { id: mapping.id, organizationId },
    data: { source: { ...source, publishedBody: remote.body }, state },
  });
  if (choice === GitHubSyncConflictChoice.Github) {
    const body = stripIssuePublicationFooter(
      remote.body,
      `<!-- closedloop-comment:${organizationId}:${commentId} -->`
    );
    await applyRemoteIssueCommentConflict(db, {
      organizationId,
      artifactId,
      commentId,
      threadId: mapping.comment.threadId,
      body,
      deleted: remote.deleted,
    });
    await db.gitHubSyncRequest.deleteMany({
      where: {
        organizationId,
        kind: GitHubSyncWorkKind.PublishComment,
        payload: { path: ["commentId"], equals: commentId },
      },
    });
  } else {
    if (remote.deleted) {
      await db.gitHubIssueCommentMirror.updateMany({
        where: { id: mapping.id, organizationId },
        data: {
          providerId: null,
          providerNodeId: null,
          source: {
            ...source,
            publishedBody: remote.body,
            createAttempted: false,
          },
        },
      });
    }
    await db.gitHubSyncRequest.updateMany({
      where: {
        organizationId,
        kind: GitHubSyncWorkKind.PublishComment,
        payload: { path: ["commentId"], equals: commentId },
      },
      data: {
        nextAttemptAt: new Date(),
        lastError: null,
        claimGeneration: { increment: 1 },
      },
    });
  }
}

async function currentCommentChoice(
  db: Prisma.TransactionClient,
  organizationId: string,
  key: string,
  rawPair: unknown,
  choice: GitHubSyncConflictResolution["choices"][string]
) {
  const local = parseJsonObject(parseJsonObject(rawPair)?.local);
  if (
    !local ||
    typeof local.body !== "string" ||
    typeof local.deleted !== "boolean"
  ) {
    throw new Error("Invalid stored comment conflict");
  }
  const pending = await db.gitHubSyncRequest.findFirst({
    where: {
      organizationId,
      kind: GitHubSyncWorkKind.PublishComment,
      payload: { path: ["commentId"], equals: key.slice("comment:".length) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!pending) {
    return choice === GitHubSyncConflictChoice.Github;
  }
  const payload = parseJsonObject(pending.payload);
  return (
    payload?.body === local.body &&
    (payload.operation === "delete") === local.deleted
  );
}
