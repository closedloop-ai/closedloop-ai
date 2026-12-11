import { CommentTargetType } from "@repo/api/src/types/comment";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { sortByCreatedAtThenId } from "@repo/app/shared/comments/comment-sort";
import type { ArtifactCommentWrites } from "@repo/app/shared/comments/use-artifact-comment-writes";
import type { ArtifactComments } from "@repo/app/shared/comments/use-artifact-comments";
import type { AttachmentPreviewUrl } from "@repo/app/shared/comments/use-comment-attachment-previews";
import { CommentsPaneLoadStatus } from "@repo/app/shared/components/comments/comments-pane-model";
import type { TraceCommentDraftTarget } from "./comments-scope-model";
import type {
  SessionComments,
  SessionCommentsReports,
} from "./rendered-session-comments-sources";

export type MergedComments = {
  pendingDraftKeys: readonly string[];
  status: CommentsPaneLoadStatus;
  threads: readonly CommentThreadDto[];
};

type TimelineCommentsRead = Pick<
  ArtifactComments,
  "loadState" | "pendingDraftKeys" | "threads"
>;

export function mergePendingDraftKeys(
  timeline: Pick<ArtifactComments, "pendingDraftKeys">,
  sessions: readonly SessionComments[]
): readonly string[] {
  return [
    ...new Set([
      ...timeline.pendingDraftKeys,
      ...sessions.flatMap((session) => session.pendingDraftKeys),
    ]),
  ];
}

export function mergeSessionsComments({
  sessionCount,
  sessions,
  timeline,
}: {
  sessionCount: number;
  sessions: readonly SessionComments[];
  timeline: TimelineCommentsRead;
}): MergedComments {
  const byId = new Map<string, CommentThreadDto>();
  for (const thread of [
    ...timeline.threads,
    ...sessions.flatMap((session) => session.threads),
  ]) {
    byId.set(thread.id, thread);
  }
  const threads = sortByCreatedAtThenId([...byId.values()]);
  return {
    pendingDraftKeys: mergePendingDraftKeys(timeline, sessions),
    status: sessionsScopeStatus(
      timeline.loadState.status,
      sessionCount,
      sessions,
      threads.length
    ),
    threads,
  };
}

function sessionsScopeStatus(
  timelineStatus: CommentsPaneLoadStatus,
  sessionCount: number,
  sessions: readonly SessionComments[],
  threadCount: number
): CommentsPaneLoadStatus {
  if (timelineStatus !== CommentsPaneLoadStatus.Ready) {
    return timelineStatus;
  }
  const allReported = sessions.length === sessionCount;
  if (
    allReported &&
    sessions.every((session) => session.status === CommentsPaneLoadStatus.Ready)
  ) {
    return CommentsPaneLoadStatus.Ready;
  }
  const settled =
    allReported &&
    sessions.every(
      (session) =>
        session.status === CommentsPaneLoadStatus.Ready ||
        session.status === CommentsPaneLoadStatus.Error
    );
  return settled && threadCount === 0
    ? CommentsPaneLoadStatus.Error
    : CommentsPaneLoadStatus.Partial;
}

export function routeSessionsCommentWrites({
  composerTarget,
  sessionReports,
  sessions,
  timeline,
}: {
  composerTarget: TraceCommentDraftTarget | null;
  sessionReports: SessionCommentsReports;
  sessions: readonly SessionComments[];
  timeline: ArtifactComments;
}): ArtifactCommentWrites {
  const owners = [
    { threads: timeline.threads, writes: timeline },
    ...sessions.map((session) => ({
      threads: session.threads,
      writes: session.writes,
    })),
  ];
  const byThread = (threadId: string): ArtifactCommentWrites =>
    owners.find((owner) =>
      owner.threads.some((thread) => thread.id === threadId)
    )?.writes ?? timeline;
  const byComment = (commentId: string): ArtifactCommentWrites =>
    owners.find((owner) =>
      owner.threads.some((thread) =>
        thread.comments.some((comment) => comment.id === commentId)
      )
    )?.writes ?? timeline;
  const sessionTarget =
    composerTarget?.target.type === CommentTargetType.Session
      ? sessionReports.get(composerTarget.target.id)?.writes
      : undefined;
  return {
    onCreateThread: (input) =>
      (sessionTarget ?? timeline).onCreateThread(input),
    onDelete: (target) => byThread(target.threadId).onDelete(target),
    onEdit: (commentId, input) => byComment(commentId).onEdit(commentId, input),
    onReopen: (threadId) => byThread(threadId).onReopen(threadId),
    onReply: (threadId, input) => byThread(threadId).onReply(threadId, input),
    onResolve: (threadId) => byThread(threadId).onResolve(threadId),
    onRetrySync: (threadId) => byThread(threadId).onRetrySync(threadId),
  };
}

export function mergeAttachmentPreviewUrl(
  timeline: Pick<ArtifactComments, "attachmentPreviewUrl">,
  sessions: readonly Pick<SessionComments, "attachmentPreviewUrl">[]
): AttachmentPreviewUrl {
  return (attachment) => {
    for (const owner of [timeline, ...sessions]) {
      const url = owner.attachmentPreviewUrl(attachment);
      if (url) {
        return url;
      }
    }
    return;
  };
}
