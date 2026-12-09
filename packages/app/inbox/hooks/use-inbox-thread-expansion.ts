"use client";

import { useMemo, useState } from "react";
import type { MentionUser } from "../../shared/lib/mentions";
import { useCurrentUser } from "../../users/hooks/use-users";
import type { InboxRowExpansion } from "../components/first-party/inbox-thread-expansion";
import type { InboxRowViewModel } from "../lib/inbox-row-view-model";
import { newCommentIds } from "../lib/new-thread-comments";
import { useUnsubscribeThread } from "./use-artifact-subscription";
import { useInboxThread } from "./use-inbox-thread";

export function useInboxThreadExpansion({
  row,
  threadId,
  usersById,
  onResolve,
}: {
  row: InboxRowViewModel;
  threadId: string;
  usersById: ReadonlyMap<string, MentionUser>;
  onResolve: (row: InboxRowViewModel) => void;
}): InboxRowExpansion {
  const thread = useInboxThread(threadId);
  const unsubscribe = useUnsubscribeThread();
  const viewer = useCurrentUser();
  const [opened] = useState(() => ({
    unread: row.unread,
    readThroughAt: row.readThroughAt,
  }));
  const comments = thread.thread.data?.comments;
  const unseen = useMemo(
    () =>
      newCommentIds(
        comments ?? [],
        {
          active: opened.unread || row.unread,
          readThroughAt: opened.readThroughAt,
          createdAt: row.createdAt,
        },
        viewer.data?.id ?? null
      ),
    [comments, opened, row.unread, row.createdAt, viewer.data?.id]
  );
  return {
    thread: thread.thread.data ?? null,
    usersById,
    newCommentIds: unseen,
    onReply: (reply) => thread.reply.mutateAsync(reply),
    replying: thread.reply.isPending,
    onEditComment: (commentId, request) =>
      thread.update.mutateAsync({ commentId, request }),
    onDeleteComment: (commentId) => thread.remove.mutate(commentId),
    onResolve: () => onResolve(row),
    onReopen: () => thread.reopen.mutate(),
    onUnsubscribe: () => unsubscribe.mutate(threadId),
  };
}
