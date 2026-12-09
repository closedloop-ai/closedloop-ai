import {
  parseStoredCommentAnchor,
  StoredCommentAnchorReadStatus,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import {
  COMMENT_SOURCE_POLICIES,
  CommentCapability,
} from "@repo/api/src/types/comment-capabilities";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { Result } from "@repo/api/src/types/result";
import {
  CommentReanchorMode,
  Prisma,
  type TransactionClient,
} from "@repo/database";
import { publicationService } from "@/app/integrations/github/issue-sync/comment-publication-service";
import { notificationService } from "@/app/notifications/service";
import {
  refreshCommentNotificationSnippets,
  scrubDeletedCommentNotifications,
} from "@/app/notifications/service/deleted-comments";
import { scheduleNotificationWrite } from "@/lib/notification-write-effects";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { textBody } from "../mention-body";
import {
  deleteAttachmentObjects,
  removeCommentAttachmentRows,
} from "./comment-attachment-commands";
import {
  type CommentLiveState,
  type CommentViewer,
  createCommentLiveState,
  isItemGranted,
} from "./comment-capabilities";
import {
  type CommentPresenter,
  type EditableComment,
  findCommentOnTarget,
} from "./comment-command-lookup";
import {
  type CommentWrite,
  type CommentWritten,
  runCommentCommand,
} from "./comment-command-pipeline";
import {
  bindLockedDrafts,
  planEditedInlineImages,
  removeDroppedInlineImages,
} from "./comment-draft-attachment-commands";
import { recordCommentParticipants } from "./comment-participants";
import {
  CommentArtifactType,
  type CommentTarget,
  commentTargetTypeFor,
  nativeCommentPolicyKey,
} from "./comment-target";
import { ThreadChangeKind } from "./comment-thread-signal";
import { scheduleReanchorDrain } from "./document-anchors/reanchor-drain";
import { enqueueReanchorTx } from "./document-anchors/reanchor-queue";
import {
  readPersistedCommentMentions,
  resolveCommentMentions,
} from "./trace-comment-mentions";
import {
  indexTraceCommentAfterCommit,
  removeTraceCommentAfterCommit,
} from "./trace-comment-search-index";
import { settleTraceCommentSyncOnEdit } from "./trace-comment-sync-state";

type CommandActor = {
  viewer: CommentViewer;
  target: CommentTarget;
  liveState?: CommentLiveState;
};

export type CommentDeleteResult = { deleted: true };

export function editComment<T>(
  input: CommandActor & {
    commentId: string;
    body: string;
    mentions?: readonly string[];
    mentionRanges?: readonly MentionRange[];
    expectedRevision?: number;
    attachmentIds?: readonly string[];
    present: CommentPresenter<T>;
  },
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<T, CommentErrorCode>> {
  const { viewer, target } = input;
  const policyKey = nativeCommentPolicyKey(target.artifactType, target.surface);
  return runCommentCommand({
    target,
    policyKey,
    liveState: input.liveState ?? createCommentLiveState(viewer),
    capability: CommentCapability.Edit,
    recordWrite,
    write: async (tx): Promise<Result<CommentWrite<T>, CommentErrorCode>> => {
      const found = await findOwnComment(tx, {
        target,
        viewer,
        commentId: input.commentId,
        capability: CommentCapability.Edit,
      });
      if (!found.ok) {
        return found;
      }
      const comment = found.value;
      await tx.$queryRaw(Prisma.sql`SELECT c.id FROM comments c JOIN comment_threads t ON t.id = c.thread_id
        WHERE c.id = ${comment.commentId}::uuid AND t.organization_id = ${target.organizationId}::uuid FOR UPDATE OF c`);
      const previousMentions = await readPersistedCommentMentions(
        tx,
        comment.commentId
      );
      const retained =
        input.mentions === undefined && input.mentionRanges === undefined;
      const resolved = await resolveCommentMentions(tx, {
        organizationId: target.organizationId,
        artifactId: target.artifactId,
        body: input.body,
        mentions: retained ? previousMentions : input.mentions,
        mentionRanges: input.mentionRanges,
      });
      const mentions = retained ? previousMentions : resolved.mentions;
      const images = await planEditedInlineImages(tx, {
        target,
        viewer,
        commentId: comment.commentId,
        attachmentIds: input.attachmentIds,
      });
      if (!images.ok) {
        return images;
      }
      const written = await writeCommentEdit(tx, {
        commentId: comment.commentId,
        expectedRevision: input.expectedRevision,
        data: {
          body: textBody(input.body, mentions, resolved.ranges),
          bodyFormat: CommentBodyFormat.RichV1,
          plainText: input.body,
          editedAt: new Date(),
          revision: { increment: 1 },
        },
      });
      if (!written) {
        return Result.err(CommentErrorCode.StaleRevision);
      }
      await publicationService.enqueue({
        organizationId: target.organizationId,
        actorId: viewer.userId,
        artifactId: target.artifactId,
        commentId: comment.commentId,
        body: input.body,
        operation: "update",
      });
      await bindLockedDrafts(tx, {
        target,
        viewer,
        attachmentIds: images.value.bind,
        commentId: comment.commentId,
      });
      const droppedObjects = await removeDroppedInlineImages(tx, {
        commentId: comment.commentId,
        drop: images.value.drop,
      });
      await refreshCommentNotificationSnippets(tx, target.organizationId, [
        comment.commentId,
      ]);
      const previous = new Set(previousMentions);
      await recordCommentParticipants(
        tx,
        target.organizationId,
        mentions
          .filter((id) => !previous.has(id))
          .map((userId) => ({ threadId: comment.threadId, userId }))
      );
      if (comment.isRoot) {
        await settleTraceCommentSyncOnEdit(tx, {
          organizationId: target.organizationId,
          threadId: comment.threadId,
          syncStates: comment.syncStates,
        });
      }
      return Result.ok({
        changes: [
          { threadId: comment.threadId, kind: ThreadChangeKind.Updated },
        ],
        commentId: comment.commentId,
        present: (client) =>
          input.present(client, { threadId: comment.threadId }),
        afterCommit: async () => {
          await deleteAttachmentObjects(target.organizationId, droppedObjects);
          scheduleNotificationWrite(target.organizationId, () =>
            notificationService.commentWritten({
              organizationId: target.organizationId,
              commentId: comment.commentId,
              actorId: viewer.userId,
              mentionedUserIds: mentions,
              previousMentionedUserIds: previousMentions,
              isEdit: true,
            })
          );
          indexTraceCommentAfterCommit({
            organizationId: target.organizationId,
            commentId: comment.commentId,
            body: input.body,
            authorId: viewer.userId,
            anchorArtifactId: target.artifactId,
            targetType: commentTargetTypeFor(target.artifactType),
            updatedAt: new Date(),
          });
        },
      });
    },
  });
}

export function deleteComment(
  input: CommandActor & { commentId: string },
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<CommentDeleteResult, CommentErrorCode>> {
  const { viewer, target } = input;
  return runCommentCommand({
    target,
    policyKey: nativeCommentPolicyKey(target.artifactType, target.surface),
    liveState: input.liveState ?? createCommentLiveState(viewer),
    capability: CommentCapability.Delete,
    recordWrite,
    write: async (
      tx
    ): Promise<Result<CommentWrite<CommentDeleteResult>, CommentErrorCode>> => {
      const found = await findOwnComment(tx, {
        target,
        viewer,
        commentId: input.commentId,
        capability: CommentCapability.Delete,
      });
      if (!found.ok) {
        return found;
      }
      const removedCommentIds = await softDeleteComment(tx, found.value);
      await enqueueGitHubDeletes(tx, {
        target,
        actorId: viewer.userId,
        commentIds: removedCommentIds,
      });
      await scrubDeletedCommentNotifications(
        tx,
        target.organizationId,
        removedCommentIds
      );
      const removedObjects = await removeCommentAttachmentRows(
        tx,
        removedCommentIds
      );
      const closedMarkRecorded =
        found.value.isRoot &&
        (await recordClosedThreadMarkRemoval(tx, target, found.value.threadId));
      return Result.ok({
        changes: [
          { threadId: found.value.threadId, kind: ThreadChangeKind.Updated },
        ],
        commentId: found.value.commentId,
        present: () => Promise.resolve({ deleted: true } as const),
        afterCommit: async () => {
          for (const commentId of removedCommentIds) {
            removeTraceCommentAfterCommit({
              organizationId: target.organizationId,
              commentId,
            });
          }
          await deleteAttachmentObjects(target.organizationId, removedObjects);
          if (closedMarkRecorded) {
            scheduleReanchorDrain(target.artifactId);
          }
        },
      });
    },
  });
}

async function findOwnComment(
  tx: TransactionClient,
  input: {
    target: CommentTarget;
    viewer: CommentViewer;
    commentId: string;
    capability: typeof CommentCapability.Edit | typeof CommentCapability.Delete;
  }
): Promise<Result<EditableComment, CommentErrorCode>> {
  const found = await findCommentOnTarget(tx, input.target, input.commentId);
  if (!found.ok) {
    return found;
  }
  const grant =
    COMMENT_SOURCE_POLICIES[
      nativeCommentPolicyKey(input.target.artifactType, input.target.surface)
    ].capabilities[input.capability];
  return isItemGranted(grant, {
    viewerUserId: input.viewer.userId,
    commentAuthorId: found.value.authorId,
    threadAuthorId: found.value.threadAuthorId,
    threadParticipantIds: new Set(),
  })
    ? found
    : Result.err(CommentErrorCode.CapabilityDenied);
}

async function writeCommentEdit(
  tx: TransactionClient,
  input: {
    commentId: string;
    expectedRevision: number | undefined;
    data: Prisma.CommentUpdateManyMutationInput;
  }
): Promise<boolean> {
  if (input.expectedRevision === undefined) {
    await tx.comment.update({
      where: { id: input.commentId },
      data: input.data,
      select: { id: true },
    });
    return true;
  }
  const updated = await tx.comment.updateMany({
    where: {
      id: input.commentId,
      deletedAt: null,
      revision: input.expectedRevision,
    },
    data: input.data,
  });
  return updated.count > 0;
}

async function softDeleteComment(
  tx: TransactionClient,
  comment: EditableComment
): Promise<string[]> {
  const deletedAt = new Date();
  if (comment.isRoot) {
    const affected = await tx.comment.findMany({
      where: { threadId: comment.threadId, deletedAt: null },
      select: { id: true },
    });
    await tx.comment.updateMany({
      where: { threadId: comment.threadId, deletedAt: null },
      data: { deletedAt, revision: { increment: 1 } },
    });
    return affected.map((row) => row.id);
  }
  await tx.comment.update({
    where: { id: comment.commentId },
    data: { deletedAt, revision: { increment: 1 } },
    select: { id: true },
  });
  return [comment.commentId];
}

async function recordClosedThreadMarkRemoval(
  tx: TransactionClient,
  target: CommentTarget,
  threadId: string
): Promise<boolean> {
  if (!(await mayCarryMark(tx, target, threadId))) {
    return false;
  }
  await enqueueReanchorTx(tx, {
    organizationId: target.organizationId,
    artifactId: target.artifactId,
    mode: CommentReanchorMode.MISSING,
    removeClosedMarks: true,
  });
  return true;
}

async function mayCarryMark(
  tx: TransactionClient,
  target: CommentTarget,
  threadId: string
): Promise<boolean> {
  if (target.artifactType !== CommentArtifactType.Document) {
    return false;
  }
  const thread = await tx.commentThread.findFirst({
    where: {
      id: threadId,
      organizationId: target.organizationId,
      artifact: {
        id: target.artifactId,
        organizationId: target.organizationId,
      },
    },
    select: { anchor: true, artifact: { select: { slug: true } } },
  });
  if (!thread?.artifact.slug) {
    return false;
  }
  const read = parseStoredCommentAnchor(thread.anchor);
  return !(
    read.status === StoredCommentAnchorReadStatus.Valid &&
    read.anchor.kind !== CommentAnchorKind.Text
  );
}

async function enqueueGitHubDeletes(
  tx: TransactionClient,
  input: { target: CommentTarget; actorId: string; commentIds: string[] }
): Promise<void> {
  if (input.commentIds.length === 0) {
    return;
  }
  const mapped = await tx.gitHubIssueCommentMirror.findMany({
    where: {
      organizationId: input.target.organizationId,
      commentId: { in: input.commentIds },
      issueMirror: {
        organizationId: input.target.organizationId,
        artifactId: input.target.artifactId,
      },
    },
    select: { commentId: true },
  });
  for (const { commentId } of mapped) {
    await publicationService.enqueue({
      organizationId: input.target.organizationId,
      actorId: input.actorId,
      artifactId: input.target.artifactId,
      commentId,
      body: "",
      operation: "delete",
    });
  }
}
