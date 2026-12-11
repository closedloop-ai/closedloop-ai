"use client";

import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../shared/api/api-error";
import { useHttpCommentsDataSource } from "../../shared/comments/use-artifact-comments";
import {
  inboxQueryKeys,
  invalidateThreadStatusReads,
} from "../lib/inbox-query-keys";

const FORBIDDEN_STATUS = 403;

export function useResolveThread() {
  const source = useHttpCommentsDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (threadId: string): Promise<CommentThreadDto | null> => {
      try {
        return await source.resolve(threadId);
      } catch (error) {
        if (error instanceof ApiError && error.status === FORBIDDEN_STATUS) {
          return null;
        }
        throw error;
      }
    },
    onSuccess: (next, threadId) => {
      if (next) {
        queryClient.setQueryData(inboxQueryKeys.thread(threadId), next);
        invalidateThreadStatusReads(queryClient);
      }
    },
  });
}
