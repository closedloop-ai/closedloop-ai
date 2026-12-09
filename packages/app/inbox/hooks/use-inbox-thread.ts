"use client";

import type {
  CommentThreadDto,
  EditCommentRequest,
} from "@repo/api/src/types/comment-thread-dto";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useHttpCommentsDataSource } from "../../shared/comments/use-artifact-comments";
import { mentionRangesField } from "../../shared/lib/mentions";
import type { InboxReplyPayload } from "../components/first-party/inbox-thread-expansion";
import {
  inboxQueryKeys,
  invalidateThreadStatusReads,
} from "../lib/inbox-query-keys";

export function useInboxThread(threadId: string | null) {
  const source = useHttpCommentsDataSource();
  const queryClient = useQueryClient();
  const key = inboxQueryKeys.thread(threadId ?? "");
  const thread = useQuery({
    queryKey: key,
    enabled: threadId !== null,
    queryFn: ({ signal }) => source.getThread(threadId ?? "", { signal }),
  });
  const store = (next: CommentThreadDto) => queryClient.setQueryData(key, next);
  const storeStatus = (next: CommentThreadDto) => {
    store(next);
    invalidateThreadStatusReads(queryClient);
  };
  const reply = useMutation({
    mutationFn: (reply: InboxReplyPayload) =>
      source.reply(threadId ?? "", {
        body: reply.body,
        mentions: reply.mentions,
        ...mentionRangesField(reply.mentionRanges),
        clientId: crypto.randomUUID(),
      }),
    onSuccess: store,
  });
  const resolve = useMutation({
    mutationFn: () => source.resolve(threadId ?? ""),
    onSuccess: storeStatus,
  });
  const reopen = useMutation({
    mutationFn: () => source.reopen(threadId ?? ""),
    onSuccess: storeStatus,
  });
  const update = useMutation({
    mutationFn: (edit: { commentId: string; request: EditCommentRequest }) =>
      source.update(edit.commentId, edit.request),
    onSuccess: store,
  });
  const remove = useMutation({
    mutationFn: (commentId: string) => source.delete(commentId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  return { thread, reply, resolve, reopen, update, remove };
}
