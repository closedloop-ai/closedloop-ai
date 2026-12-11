import { ThreadSource, ThreadStatus } from "@repo/api/src/types/comment";
import type {
  CommentAnchor,
  CommentAnchorState,
} from "@repo/api/src/types/comment-anchor";
import {
  COMMENT_SOURCE_POLICIES,
  CommentCapability,
} from "@repo/api/src/types/comment-capabilities";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { Result } from "@repo/api/src/types/result";
import type { TransactionClient } from "@repo/database";
import { branchHasCloudEligibility } from "@/app/branches/branch-stored-gate-sql";
import { emitThreadStatusChanged } from "@/app/notifications/thread-status-signal";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import {
  type CommentLiveState,
  type CommentSourcePolicies,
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
  CommentArtifactType,
  type CommentTarget,
  commentPolicyKeyFor,
  commentThreadSources,
  nativeCommentPolicyKey,
  resolveThreadCommentTarget,
  type SourcedCommentTarget,
} from "./comment-target";
import { findThreadOrigin } from "./comment-thread-origin";
import { findArtifactThreadRow } from "./comment-thread-rows";
import { ThreadChangeKind } from "./comment-thread-signal";
import { commentAnchorToStoredJson } from "./trace-comment-anchor-json";
import {
  abandonTraceCommentSync,
  retryTraceCommentSync,
} from "./trace-comment-sync-state";

type CommandActor = {
  viewer: CommentViewer;
  target: CommentTarget;
  liveState?: CommentLiveState;
};

export type SyncStateLocator = { commentId: string } | { threadId: string };

export function markSyncAbandoned<T>(
  input: CommandActor & {
    comment: SyncStateLocator;
    present: CommentPresenter<T>;
  },
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<T, CommentErrorCode>> {
  return writeSyncState(input, recordWrite, (tx, comment) =>
    abandonTraceCommentSync(tx, {
      organizationId: input.target.organizationId,
      threadId: comment.threadId,
    })
  );
}

export function retrySync<T>(
  input: CommandActor & {
    comment: SyncStateLocator;
    present: CommentPresenter<T>;
  },
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<T, CommentErrorCode>> {
  return writeSyncState(input, recordWrite, (tx, comment) =>
    retryTraceCommentSync(tx, {
      threadId: comment.threadId,
      syncStates: comment.syncStates,
    })
  );
}

export function resolveCommentThread<T>(
  input: ThreadStatusInput<T>,
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<T, CommentErrorCode>> {
  return setThreadStatus(input, ThreadStatus.Resolved, recordWrite);
}

export function reopenCommentThread<T>(
  input: ThreadStatusInput<T>,
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<T, CommentErrorCode>> {
  return setThreadStatus(input, ThreadStatus.Open, recordWrite);
}

export async function reanchor(input: {
  organizationId: string;
  threadId: string;
  anchor: CommentAnchor;
  anchorState: CommentAnchorState;
  liveState: CommentLiveState;
  policies?: CommentSourcePolicies;
}): Promise<Result<{ threadId: string }, CommentErrorCode>> {
  const located = await resolveThreadCommentTarget(input);
  if (!located.ok) {
    return located;
  }
  const { target, source } = located.value;
  const policyKey = commentPolicyKeyFor(
    target.artifactType,
    source,
    target.surface
  );
  if (!policyKey) {
    return Result.err(CommentErrorCode.ArtifactTypeNotSupported);
  }
  return runCommentCommand({
    target,
    policyKey,
    liveState: input.liveState,
    capability: null,
    anchor: input.anchor,
    policies: input.policies,
    write: async (
      tx,
      { anchor }
    ): Promise<
      Result<CommentWrite<{ threadId: string }>, CommentErrorCode>
    > => {
      if (!anchor) {
        return Result.err(CommentErrorCode.AnchorInvalid);
      }
      const updated = await tx.commentThread.updateMany({
        where: {
          id: input.threadId,
          organizationId: target.organizationId,
          artifactId: target.artifactId,
        },
        data: {
          anchor: commentAnchorToStoredJson(anchor),
          anchorState: input.anchorState,
        },
      });
      if (updated.count === 0) {
        return Result.err(CommentErrorCode.NotFound);
      }
      return Result.ok({
        changes: [{ threadId: input.threadId, kind: ThreadChangeKind.Updated }],
        present: () => Promise.resolve({ threadId: input.threadId }),
      });
    },
  });
}

type ThreadStatusInput<T> = {
  viewer: CommentViewer;
  threadId: string;
  present: CommentPresenter<T>;
  located?: SourcedCommentTarget;
  liveState?: CommentLiveState;
  policies?: CommentSourcePolicies;
};

async function setThreadStatus<T>(
  input: ThreadStatusInput<T>,
  status: ThreadStatus,
  recordWrite: RecordWriteInTransaction<CommentWritten> | undefined
): Promise<Result<T, CommentErrorCode>> {
  const located: Result<SourcedCommentTarget, CommentErrorCode> = input.located
    ? Result.ok(input.located)
    : await resolveThreadCommentTarget({
        organizationId: input.viewer.organizationId,
        threadId: input.threadId,
      });
  if (!located.ok) {
    return located;
  }
  const { target, source } = located.value;
  const policyKey = commentPolicyKeyFor(
    target.artifactType,
    source,
    target.surface
  );
  if (!policyKey) {
    return Result.err(CommentErrorCode.ArtifactTypeNotSupported);
  }
  const capability =
    status === ThreadStatus.Resolved
      ? CommentCapability.Resolve
      : CommentCapability.Reopen;
  const policies = input.policies ?? COMMENT_SOURCE_POLICIES;
  return runCommentCommand({
    target,
    policyKey,
    liveState: input.liveState ?? createCommentLiveState(input.viewer),
    capability,
    policies,
    recordWrite,
    write: async (tx): Promise<Result<CommentWrite<T>, CommentErrorCode>> => {
      const thread = await findArtifactThreadRow(tx, {
        organizationId: target.organizationId,
        artifactId: target.artifactId,
        threadId: input.threadId,
        sources: commentThreadSources(target.artifactType),
      });
      const origin = thread?.comments[0]
        ? await findThreadOrigin(tx, {
            organizationId: target.organizationId,
            threadId: thread.id,
          })
        : null;
      if (!(thread && origin)) {
        return Result.err(CommentErrorCode.NotFound);
      }
      const granted = isItemGranted(
        policies[policyKey].capabilities[capability],
        {
          viewerUserId: input.viewer.userId,
          commentAuthorId: origin.authorId,
          threadAuthorId: origin.authorId,
          threadParticipantIds: await findThreadParticipantIds(
            tx,
            target,
            thread
          ),
        }
      );
      if (!granted) {
        return Result.err(CommentErrorCode.CapabilityDenied);
      }
      const { count } = await tx.commentThread.updateMany({
        where: { id: thread.id, status: { not: status } },
        data:
          status === ThreadStatus.Resolved
            ? {
                status,
                resolvedAt: new Date(),
                resolvedById: input.viewer.userId,
              }
            : { status, resolvedAt: null, resolvedById: null },
      });
      if (count > 0) {
        await emitThreadStatusChanged(tx, thread.id);
      }
      return Result.ok({
        changes:
          count === 0
            ? []
            : [{ threadId: thread.id, kind: ThreadChangeKind.Updated }],
        present: (client) => input.present(client, { threadId: thread.id }),
      });
    },
  });
}

function writeSyncState<T>(
  input: CommandActor & {
    comment: SyncStateLocator;
    present: CommentPresenter<T>;
  },
  recordWrite: RecordWriteInTransaction<CommentWritten> | undefined,
  write: (tx: TransactionClient, comment: EditableComment) => Promise<boolean>
): Promise<Result<T, CommentErrorCode>> {
  const { viewer, target } = input;
  const policyKey = nativeCommentPolicyKey(target.artifactType, target.surface);
  return runCommentCommand({
    target,
    policyKey,
    liveState: input.liveState ?? createCommentLiveState(viewer),
    capability: CommentCapability.RetrySync,
    recordWrite,
    write: async (tx): Promise<Result<CommentWrite<T>, CommentErrorCode>> => {
      const found = await findSyncStateComment(tx, target, input.comment);
      if (!found.ok) {
        return found;
      }
      const comment = found.value;
      if (comment.authorId !== viewer.userId) {
        return Result.err(CommentErrorCode.CapabilityDenied);
      }
      if (!comment.isRoot) {
        return Result.err(CommentErrorCode.NotFound);
      }
      if (!(await isTargetStillServed(tx, target))) {
        return Result.err(CommentErrorCode.NotFound);
      }
      const changed = await write(tx, comment);
      return Result.ok({
        changes: changed
          ? [{ threadId: comment.threadId, kind: ThreadChangeKind.Updated }]
          : [],
        commentId: comment.commentId,
        present: (client) =>
          input.present(client, { threadId: comment.threadId }),
      });
    },
  });
}

async function isTargetStillServed(
  tx: TransactionClient,
  target: CommentTarget
): Promise<boolean> {
  return (
    target.artifactType !== CommentArtifactType.Branch ||
    (await branchHasCloudEligibility(
      tx,
      target.organizationId,
      target.artifactId
    ))
  );
}

async function findThreadParticipantIds(
  tx: TransactionClient,
  target: CommentTarget,
  thread: { id: string; comments: readonly { authorId: string }[] }
): Promise<Set<string>> {
  const participantIds = new Set(
    thread.comments.map((comment) => comment.authorId)
  );
  if (target.artifactType !== CommentArtifactType.Document) {
    return participantIds;
  }
  const authors = await tx.comment.findMany({
    where: { threadId: thread.id },
    select: { authorId: true },
    distinct: ["authorId"],
  });
  for (const { authorId } of authors) {
    participantIds.add(authorId);
  }
  return participantIds;
}

async function findSyncStateComment(
  tx: TransactionClient,
  target: CommentTarget,
  locator: SyncStateLocator
): Promise<Result<EditableComment, CommentErrorCode>> {
  if ("commentId" in locator) {
    return findCommentOnTarget(tx, target, locator.commentId);
  }
  const thread = await findArtifactThreadRow(tx, {
    organizationId: target.organizationId,
    artifactId: target.artifactId,
    threadId: locator.threadId,
  });
  const rootId =
    thread?.source === ThreadSource.Native ? thread.comments[0]?.id : undefined;
  return rootId
    ? findCommentOnTarget(tx, target, rootId)
    : Result.err(CommentErrorCode.NotFound);
}
