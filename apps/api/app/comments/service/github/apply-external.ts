import { ThreadSource, type TransactionClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  CommentDataInvalidReason,
  reportCommentDataInvalid,
} from "@/app/comments/comment-data-invalid";
import { createExternalGitHubAuthorResolutionCache } from "@/app/comments/external-author-resolution-cache";
import { notificationService } from "@/app/notifications/service";
import {
  refreshCommentNotificationSnippets,
  scrubDeletedCommentNotifications,
} from "@/app/notifications/service/deleted-comments";
import { scheduleNotificationWrite } from "@/lib/notification-write-effects";
import { isWithinTrustedFutureBoundary } from "@/lib/trusted-timestamp";
import { commitThreadChanges } from "../comment-command-pipeline";
import { recordCreatedCommentParticipants } from "../comment-participants";
import { CommentArtifactType } from "../comment-target";
import { ThreadChangeKind } from "../comment-thread-signal";
import {
  resolveThreadByExternalId,
  unresolveThreadByExternalId,
} from "../thread-resolution";
import {
  type ApplyExternalContext,
  loadStoredGitHubComments,
  lockGitHubComments,
  markGitHubCommentSynced,
  recordThreadChange,
  storedCommentKey,
} from "./apply-external-context";
import {
  type ApplyExternalInput,
  ApplyExternalOutcome,
  type ApplyExternalResult,
  type GitHubCommentDeleteEvent,
  type GitHubExternalEvent,
  GitHubExternalEventKind,
  type GitHubListCleanupEvent,
  type GitHubThreadStatusEvent,
  type GitHubUpsertEvent,
} from "./apply-external-events";
import { applyUpsertEvent, upsertEventComments } from "./apply-external-upsert";
import {
  softDeleteAbsentGitHubComments,
  softDeleteGitHubCommentRowsByRemoteId,
} from "./github-projection-delete";
import {
  GitHubProjectionNoWriteError,
  requireRemoteCommentId,
} from "./github-projection-identity";

const LOG_PREFIX = "[comments/applyExternal]";

export async function applyExternal(
  input: ApplyExternalInput,
  deferAfterCommit?: (effect: () => void) => void
): Promise<ApplyExternalResult> {
  const notificationCommentIds: string[] = [];
  const result = await withDb.tx((tx) =>
    applyExternalInTransaction(tx, input, notificationCommentIds)
  );
  if (notificationCommentIds.length > 0) {
    const notify = () =>
      scheduleNotificationWrite(input.organizationId, () =>
        notificationService.commentWrittenBatch(
          input.organizationId,
          notificationCommentIds.map((commentId) => ({ commentId }))
        )
      );
    if (deferAfterCommit) {
      deferAfterCommit(notify);
    } else {
      notify();
    }
  }
  return result;
}

async function applyExternalInTransaction(
  tx: TransactionClient,
  input: ApplyExternalInput,
  notificationCommentIds: string[]
): Promise<ApplyExternalResult> {
  const pullRequest = await tx.pullRequestDetail.findFirst({
    where: {
      id: input.pullRequestDetailId,
      branchArtifactId: input.branchArtifactId,
      organizationId: input.organizationId,
    },
    select: { number: true, repositoryId: true, repositoryFullName: true },
  });
  if (!pullRequest) {
    return {
      outcomes: input.events.map(() => ApplyExternalOutcome.NotFound),
      changedThreadIds: [],
    };
  }
  const remoteIds = input.events.flatMap(eventRemoteCommentIds);
  await lockGitHubComments(tx, input.organizationId, remoteIds);
  const ctx: ApplyExternalContext = {
    tx,
    organizationId: input.organizationId,
    branchArtifactId: input.branchArtifactId,
    pullRequestDetailId: input.pullRequestDetailId,
    pullNumber: pullRequest.number,
    repositoryId: pullRequest.repositoryId,
    repositoryFullName: pullRequest.repositoryFullName,
    fetchProvenance: input.fetchProvenance,
    now: new Date(),
    stored: await loadStoredGitHubComments(tx, input, remoteIds),
    changes: new Map(),
    retractedComments: 0,
    notificationCommentIds,
    editedCommentIds: [],
  };
  const resolveAuthor = createExternalGitHubAuthorResolutionCache(
    tx,
    input.organizationId
  );

  const outcomes: ApplyExternalOutcome[] = [];
  for (const event of input.events) {
    outcomes.push(await applyEventOrSkip(ctx, event, resolveAuthor));
  }

  await recordCreatedCommentParticipants(
    tx,
    input.organizationId,
    notificationCommentIds
  );
  await refreshCommentNotificationSnippets(
    tx,
    input.organizationId,
    ctx.editedCommentIds
  );
  const changes = [...ctx.changes.values()];
  await commitThreadChanges(tx, {
    target: {
      organizationId: input.organizationId,
      artifactId: input.branchArtifactId,
      artifactType: CommentArtifactType.Branch,
    },
    outboundSyncProvider: null,
    changes,
  });
  return {
    outcomes,
    changedThreadIds: changes.map((c) => c.threadId),
    ...(ctx.retractedComments > 0
      ? { retractedComments: ctx.retractedComments }
      : {}),
  };
}

async function applyEventOrSkip(
  ctx: ApplyExternalContext,
  event: GitHubExternalEvent,
  resolveAuthor: ReturnType<typeof createExternalGitHubAuthorResolutionCache>
): Promise<ApplyExternalOutcome> {
  try {
    return await applyEvent(ctx, event, resolveAuthor);
  } catch (error) {
    if (!(error instanceof GitHubProjectionNoWriteError)) {
      throw error;
    }
    log.warn(`${LOG_PREFIX} Skipping projection no-write`, {
      code: error.code,
      details: error.details,
      eventKind: event.kind,
      organizationId: ctx.organizationId,
      branchArtifactId: ctx.branchArtifactId,
      pullRequestDetailId: ctx.pullRequestDetailId,
    });
    return ApplyExternalOutcome.NoWrite;
  }
}

function applyEvent(
  ctx: ApplyExternalContext,
  event: GitHubExternalEvent,
  resolveAuthor: ReturnType<typeof createExternalGitHubAuthorResolutionCache>
): Promise<ApplyExternalOutcome> {
  switch (event.kind) {
    case GitHubExternalEventKind.ReviewThreadUpsert:
    case GitHubExternalEventKind.IssueCommentUpsert:
    case GitHubExternalEventKind.ReviewSummaryUpsert:
      return applyUpsertEvent(ctx, event, resolveAuthor);
    case GitHubExternalEventKind.CommentDelete:
      return applyCommentDelete(ctx, event);
    case GitHubExternalEventKind.ListCleanup:
      return applyListCleanup(ctx, event);
    case GitHubExternalEventKind.ThreadStatus:
      return applyThreadStatus(ctx, event);
    default:
      return assertNever(event);
  }
}

async function applyCommentDelete(
  ctx: ApplyExternalContext,
  event: GitHubCommentDeleteEvent
): Promise<ApplyExternalOutcome> {
  const stored = ctx.stored.get(
    storedCommentKey(event.threadKind, event.githubCommentId)
  );
  if (!stored) {
    return ApplyExternalOutcome.NotFound;
  }
  if (stored.deleted) {
    return ApplyExternalOutcome.Unchanged;
  }
  if (
    event.providerUpdatedAt &&
    !isWithinTrustedFutureBoundary(event.providerUpdatedAt, ctx.now)
  ) {
    reportCommentDataInvalid({
      reason: CommentDataInvalidReason.ProviderTimestampInFuture,
      organizationId: ctx.organizationId,
      threadId: stored.threadId,
      providerObjectId: requireRemoteCommentId(event.githubCommentId),
    });
    return ApplyExternalOutcome.RejectedFuture;
  }
  const rows = await softDeleteGitHubCommentRowsByRemoteId(ctx.tx, {
    organizationId: ctx.organizationId,
    branchArtifactId: ctx.branchArtifactId,
    pullRequestDetailId: ctx.pullRequestDetailId,
    githubCommentId: event.githubCommentId,
    threadKind: event.threadKind,
    deletedAt: ctx.now,
    fetchProvenance: ctx.fetchProvenance,
  });
  if (rows.commentIds.length === 0) {
    return ApplyExternalOutcome.NotFound;
  }
  for (const commentId of rows.commentIds) {
    await markGitHubCommentSynced(ctx, {
      commentId,
      providerUpdatedAt: event.providerUpdatedAt ?? stored.key,
      syncedRevision: stored.revision,
    });
  }
  await scrubDeletedCommentNotifications(
    ctx.tx,
    ctx.organizationId,
    rows.commentIds
  );
  recordUpdatedThreads(ctx, rows.threadIds);
  return ApplyExternalOutcome.Applied;
}

async function applyListCleanup(
  ctx: ApplyExternalContext,
  event: GitHubListCleanupEvent
): Promise<ApplyExternalOutcome> {
  const rows = await softDeleteAbsentGitHubComments(
    ctx.tx,
    {
      organizationId: ctx.organizationId,
      branchArtifactId: ctx.branchArtifactId,
      pullRequestDetailId: ctx.pullRequestDetailId,
      threadKind: event.threadKind,
      liveGithubCommentIds: event.liveGithubCommentIds,
      listedAt: event.listedAt,
      maxComments: event.maxComments,
      deletedAt: ctx.now,
      fetchProvenance: ctx.fetchProvenance,
    },
    (githubCommentIds) =>
      lockGitHubComments(ctx.tx, ctx.organizationId, githubCommentIds)
  );
  await scrubDeletedCommentNotifications(
    ctx.tx,
    ctx.organizationId,
    rows.commentIds
  );
  recordUpdatedThreads(ctx, rows.threadIds);
  ctx.retractedComments += rows.commentIds.length;
  return rows.threadIds.length > 0
    ? ApplyExternalOutcome.Applied
    : ApplyExternalOutcome.Unchanged;
}

async function applyThreadStatus(
  ctx: ApplyExternalContext,
  event: GitHubThreadStatusEvent
): Promise<ApplyExternalOutcome> {
  const thread = await ctx.tx.commentThread.findFirst({
    where: {
      organizationId: ctx.organizationId,
      externalId: event.threadExternalId,
      artifactId: ctx.branchArtifactId,
      source: ThreadSource.GITHUB,
    },
    select: { id: true },
  });
  if (!thread) {
    return ApplyExternalOutcome.NotFound;
  }
  const result = event.resolved
    ? await resolveThreadByExternalId(
        ctx.organizationId,
        event.threadExternalId,
        event.resolvedAt,
        { resolvedById: event.resolvedById, attribution: event.attribution }
      )
    : await unresolveThreadByExternalId(
        ctx.organizationId,
        event.threadExternalId
      );
  if (!result || result.kind === "noop") {
    return ApplyExternalOutcome.Unchanged;
  }
  recordUpdatedThreads(ctx, [result.thread.id]);
  return ApplyExternalOutcome.Applied;
}

function recordUpdatedThreads(
  ctx: ApplyExternalContext,
  threadIds: readonly string[]
): void {
  for (const threadId of threadIds) {
    recordThreadChange(ctx, { threadId, kind: ThreadChangeKind.Updated });
  }
}

function eventRemoteCommentIds(event: GitHubExternalEvent): string[] {
  if (isUpsertEvent(event)) {
    const ids = upsertEventComments(event).map((comment) =>
      requireRemoteCommentId(comment.githubCommentId)
    );
    if (event.kind === GitHubExternalEventKind.ReviewThreadUpsert) {
      ids.push(requireRemoteCommentId(event.rootCommentId));
    }
    return ids;
  }
  if (event.kind === GitHubExternalEventKind.CommentDelete) {
    return [requireRemoteCommentId(event.githubCommentId)];
  }
  return [];
}

function isUpsertEvent(event: GitHubExternalEvent): event is GitHubUpsertEvent {
  return (
    event.kind === GitHubExternalEventKind.ReviewThreadUpsert ||
    event.kind === GitHubExternalEventKind.IssueCommentUpsert ||
    event.kind === GitHubExternalEventKind.ReviewSummaryUpsert
  );
}

function assertNever(event: never): never {
  throw new Error(`Unhandled GitHub external event: ${JSON.stringify(event)}`);
}
