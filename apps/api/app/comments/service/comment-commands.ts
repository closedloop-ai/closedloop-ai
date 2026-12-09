import {
  type CommentSurface,
  ThreadSource,
  ThreadStatus,
  type TraceCommentKind,
} from "@repo/api/src/types/comment";
import { CommentAnchorState } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentCapability } from "@repo/api/src/types/comment-capabilities";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import {
  CommentBodyFormat,
  CommentDestination,
} from "@repo/api/src/types/comment-thread-dto";
import { Result } from "@repo/api/src/types/result";
import { CommentReanchorMode, type TransactionClient } from "@repo/database";
import { publicationService } from "@/app/integrations/github/issue-sync/comment-publication-service";
import { notificationService } from "@/app/notifications/service";
import { scheduleNotificationWrite } from "@/lib/notification-write-effects";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { textBody } from "../mention-body";
import {
  type CommentLiveState,
  type CommentViewer,
  createCommentLiveState,
  isCommentKindAvailable,
} from "./comment-capabilities";
import type { CommentPresenter } from "./comment-command-lookup";
import { isThreadOnTargetSurface } from "./comment-command-lookup";
import {
  type CommentWrite,
  type CommentWritten,
  runCommentCommand,
} from "./comment-command-pipeline";
import {
  bindLockedDrafts,
  lockBindableDrafts,
} from "./comment-draft-attachment-commands";
import { recordCommentParticipants } from "./comment-participants";
import {
  CommentArtifactType,
  type CommentTarget,
  commentTargetTypeFor,
  commentThreadSources,
  defaultCommentSurface,
  isSurfaceOnArtifactType,
  nativeCommentPolicyKey,
} from "./comment-target";
import {
  type CommentThreadRow,
  commentThreadRowSelect,
  findArtifactThreadRow,
  findArtifactThreadRowForComment,
} from "./comment-thread-rows";
import { ThreadChangeKind } from "./comment-thread-signal";
import { scheduleReanchorDrain } from "./document-anchors/reanchor-drain";
import { enqueueReanchorTx } from "./document-anchors/reanchor-queue";
import { commentAnchorToStoredJson } from "./trace-comment-anchor-json";
import { resolveCommentMentions } from "./trace-comment-mentions";
import { buildTraceCommentMetadata } from "./trace-comment-metadata";
import { indexTraceCommentAfterCommit } from "./trace-comment-search-index";

type CommandActor = {
  viewer: CommentViewer;
  target: CommentTarget;
  liveState?: CommentLiveState;
};

export type ReplyLocator = { threadId: string } | { rootCommentId: string };

export async function createThread<T>(
  input: CommandActor & {
    surface?: CommentSurface;
    anchor: unknown;
    body: string;
    mentions?: readonly string[];
    mentionRanges?: readonly MentionRange[];
    kind?: TraceCommentKind;
    clientId: string | null;
    destination?: CommentDestination;
    attachmentIds?: readonly string[];
    present: CommentPresenter<T>;
  },
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<T, CommentErrorCode>> {
  const { viewer, target } = input;
  const liveState = input.liveState ?? createCommentLiveState(viewer);
  const surface = input.surface ?? defaultCommentSurface(target.artifactType);
  const policyKey = nativeCommentPolicyKey(target.artifactType, surface);
  if (!isSurfaceOnArtifactType(surface, target.artifactType)) {
    return Result.err(CommentErrorCode.AnchorInvalid);
  }
  if (
    input.kind &&
    !(await isCommentKindAvailable(policyKey, input.kind, liveState))
  ) {
    return Result.err(CommentErrorCode.CapabilityDenied);
  }
  const targetRecord = {
    artifactId: target.artifactId,
    target: {
      type: commentTargetTypeFor(target.artifactType),
      id: target.artifactId,
    },
    surface,
  };

  return refuseUnpublishedDestination(
    runCommentCommand({
      target,
      policyKey,
      liveState,
      capability: CommentCapability.CreateThread,
      anchor: input.anchor,
      clientId: input.clientId,
      recordWrite,
      write: async (
        tx,
        { anchor }
      ): Promise<Result<CommentWrite<T>, CommentErrorCode>> => {
        const replayed = await replayThreadByClientId(tx, target, input);
        if (replayed) {
          return replayed;
        }
        if (!anchor) {
          return Result.err(CommentErrorCode.AnchorInvalid);
        }
        const { mentions, ranges } = await resolveCommentMentions(tx, {
          organizationId: target.organizationId,
          artifactId: target.artifactId,
          body: input.body,
          mentions: input.mentions,
          mentionRanges: input.mentionRanges,
        });
        const drafts = await lockBindableDrafts(tx, {
          target,
          viewer,
          attachmentIds: input.attachmentIds,
        });
        if (!drafts.ok) {
          return (await replayThreadByClientId(tx, target, input)) ?? drafts;
        }
        const placesMark =
          target.artifactType === CommentArtifactType.Document &&
          anchor.kind === CommentAnchorKind.Text;
        const thread = await tx.commentThread.create({
          data: {
            organizationId: target.organizationId,
            artifactId: target.artifactId,
            source: ThreadSource.Native,
            status: ThreadStatus.Open,
            metadata: buildTraceCommentMetadata(targetRecord, input.kind),
            anchor: commentAnchorToStoredJson(anchor),
            anchorState: placesMark ? null : CommentAnchorState.Anchored,
            createdById: viewer.userId,
            ...(input.clientId ? { externalId: input.clientId } : {}),
            comments: {
              create: {
                authorId: viewer.userId,
                body: textBody(input.body, mentions, ranges),
                bodyFormat: CommentBodyFormat.RichV1,
                plainText: input.body,
              },
            },
          },
          select: commentThreadRowSelect,
        });
        const root = thread.comments[0];
        if (root && input.destination === CommentDestination.Github) {
          await enqueueGitHubPublication({
            organizationId: target.organizationId,
            actorId: viewer.userId,
            artifactId: target.artifactId,
            commentId: root.id,
            body: input.body,
            operation: "create",
          });
        }
        await bindLockedDrafts(tx, {
          target,
          viewer,
          attachmentIds: drafts.value,
          commentId: root?.id ?? null,
        });
        if (placesMark) {
          await enqueueReanchorTx(tx, {
            organizationId: target.organizationId,
            artifactId: target.artifactId,
            mode: CommentReanchorMode.MISSING,
          });
        }
        await recordCommentParticipants(
          tx,
          target.organizationId,
          [viewer.userId, ...mentions].map((userId) => ({
            threadId: thread.id,
            userId,
          }))
        );
        return Result.ok({
          ...presentThread(thread, input.present, drafts.value.length > 0),
          changes: [
            {
              threadId: thread.id,
              kind: ThreadChangeKind.Created,
              revision: thread.revision,
            },
          ],
          afterCommit: () => {
            if (placesMark) {
              scheduleReanchorDrain(target.artifactId);
            }
            if (!root) {
              return;
            }
            scheduleNotificationWrite(target.organizationId, () =>
              notificationService.recordCommentCreated({
                organizationId: target.organizationId,
                commentId: root.id,
                actorId: viewer.userId,
                artifactId: target.artifactId,
                threadId: thread.id,
                isRoot: true,
              })
            );
            indexTraceCommentAfterCommit({
              organizationId: target.organizationId,
              commentId: root.id,
              body: input.body,
              authorId: viewer.userId,
              anchorArtifactId: target.artifactId,
              targetType: targetRecord.target.type,
              updatedAt: new Date(),
            });
          },
        });
      },
    })
  );
}

export function reply<T>(
  input: CommandActor & {
    thread: ReplyLocator;
    body: string;
    mentions?: readonly string[];
    mentionRanges?: readonly MentionRange[];
    clientId: string | null;
    destination?: CommentDestination;
    attachmentIds?: readonly string[];
    present: CommentPresenter<T>;
  },
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<T, CommentErrorCode>> {
  const { viewer, target } = input;
  const surface = target.surface ?? defaultCommentSurface(target.artifactType);
  return refuseUnpublishedDestination(
    runCommentCommand({
      target,
      policyKey: nativeCommentPolicyKey(target.artifactType, surface),
      liveState: input.liveState ?? createCommentLiveState(viewer),
      capability: CommentCapability.Reply,
      clientId: input.clientId,
      recordWrite,
      write: async (tx): Promise<Result<CommentWrite<T>, CommentErrorCode>> => {
        const thread = await findReplyThread(tx, target, input.thread);
        if (!thread) {
          return Result.err(CommentErrorCode.NotFound);
        }
        const replayed = await replayReplyByClientId(tx, thread.id, input);
        if (replayed) {
          return replayed;
        }
        const { mentions, ranges } = await resolveCommentMentions(tx, {
          organizationId: target.organizationId,
          artifactId: target.artifactId,
          body: input.body,
          mentions: input.mentions,
          mentionRanges: input.mentionRanges,
        });
        const drafts = await lockBindableDrafts(tx, {
          target,
          viewer,
          attachmentIds: input.attachmentIds,
        });
        if (!drafts.ok) {
          return (await replayReplyByClientId(tx, thread.id, input)) ?? drafts;
        }
        const created = await tx.comment.create({
          data: {
            threadId: thread.id,
            authorId: viewer.userId,
            body: textBody(input.body, mentions, ranges),
            bodyFormat: CommentBodyFormat.RichV1,
            plainText: input.body,
            ...(input.clientId ? { externalId: input.clientId } : {}),
          },
          select: { id: true },
        });
        if (input.destination === CommentDestination.Github) {
          await enqueueGitHubPublication({
            organizationId: target.organizationId,
            actorId: viewer.userId,
            artifactId: target.artifactId,
            commentId: created.id,
            body: input.body,
            operation: "create",
          });
        }
        await bindLockedDrafts(tx, {
          target,
          viewer,
          attachmentIds: drafts.value,
          commentId: created.id,
        });
        await recordCommentParticipants(
          tx,
          target.organizationId,
          [viewer.userId, ...mentions].map((userId) => ({
            threadId: thread.id,
            userId,
          }))
        );
        return Result.ok({
          changes: [{ threadId: thread.id, kind: ThreadChangeKind.Updated }],
          commentId: created.id,
          present: (client) => input.present(client, { threadId: thread.id }),
          afterCommit: () => {
            scheduleNotificationWrite(target.organizationId, () =>
              notificationService.recordCommentCreated({
                organizationId: target.organizationId,
                commentId: created.id,
                actorId: viewer.userId,
                artifactId: target.artifactId,
                threadId: thread.id,
                isRoot: false,
              })
            );
            indexTraceCommentAfterCommit({
              organizationId: target.organizationId,
              commentId: created.id,
              body: input.body,
              authorId: viewer.userId,
              anchorArtifactId: target.artifactId,
              targetType: commentTargetTypeFor(target.artifactType),
              updatedAt: new Date(),
            });
          },
        });
      },
    })
  );
}

function presentThread<T>(
  row: CommentThreadRow,
  present: CommentPresenter<T>,
  reread = false
): CommentWrite<T> {
  return {
    changes: [],
    commentId: row.comments[0]?.id,
    present: (tx) =>
      present(tx, { threadId: row.id, ...(reread ? {} : { row }) }),
  };
}

async function findReplyThread(
  tx: TransactionClient,
  target: CommentTarget,
  locator: ReplyLocator
): Promise<CommentThreadRow | null> {
  const scope = {
    organizationId: target.organizationId,
    artifactId: target.artifactId,
    sources: commentThreadSources(target.artifactType),
  };
  const thread =
    "threadId" in locator
      ? await findArtifactThreadRow(tx, {
          ...scope,
          threadId: locator.threadId,
        })
      : await findArtifactThreadRowForComment(tx, {
          ...scope,
          commentId: locator.rootCommentId,
        });
  if (!(thread && isThreadOnTargetSurface(thread, target))) {
    return null;
  }
  const root = thread.comments[0];
  if (!root) {
    return null;
  }
  return "rootCommentId" in locator && root.id !== locator.rootCommentId
    ? null
    : thread;
}

async function replayThreadByClientId<T>(
  tx: TransactionClient,
  target: CommentTarget,
  input: { clientId: string | null; present: CommentPresenter<T> }
): Promise<Result<CommentWrite<T>, CommentErrorCode> | null> {
  if (!input.clientId) {
    return null;
  }
  const existing = await tx.commentThread.findUnique({
    where: {
      organizationId_externalId: {
        organizationId: target.organizationId,
        externalId: input.clientId,
      },
    },
    select: commentThreadRowSelect,
  });
  return existing ? Result.ok(presentThread(existing, input.present)) : null;
}

async function replayReplyByClientId<T>(
  tx: TransactionClient,
  threadId: string,
  input: { clientId: string | null; present: CommentPresenter<T> }
): Promise<Result<CommentWrite<T>, CommentErrorCode> | null> {
  if (!input.clientId) {
    return null;
  }
  const existing = await tx.comment.findUnique({
    where: { externalId: input.clientId },
    select: { id: true, threadId: true },
  });
  if (!existing) {
    return null;
  }
  if (existing.threadId !== threadId) {
    return Result.err(CommentErrorCode.ClientIdConflict);
  }
  return Result.ok({
    changes: [],
    commentId: existing.id,
    present: (client) => input.present(client, { threadId }),
  });
}

class GitHubPublicationRefused extends Error {}

async function enqueueGitHubPublication(
  input: Parameters<typeof publicationService.enqueue>[0]
) {
  const queued = await publicationService.enqueue(input);
  if (!queued.ok) {
    throw new GitHubPublicationRefused();
  }
}

async function refuseUnpublishedDestination<T>(
  command: Promise<Result<T, CommentErrorCode>>
): Promise<Result<T, CommentErrorCode>> {
  try {
    return await command;
  } catch (error) {
    if (error instanceof GitHubPublicationRefused) {
      return Result.err(CommentErrorCode.CapabilityDenied);
    }
    throw error;
  }
}
