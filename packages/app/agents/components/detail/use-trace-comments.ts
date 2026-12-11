"use client";

import type {
  BranchTraceCommentCollectionQuery,
  TraceComment,
  TraceCommentDraft,
  TraceCommentReplyDraft,
  TraceCommentTarget,
  TraceCommentUpdate,
  TraceTextAnchor,
} from "@repo/api/src/types/comment";
import type { TraceCommentItem } from "@repo/app/shared/components/session-trace/trace-comments";
import { formatRelativeTimeOrFallback } from "@repo/app/shared/lib/date-utils";
import {
  traceCommentKeys as sharedTraceCommentKeys,
  traceCommentsLiveQueryOptions as sharedTraceCommentsLiveQueryOptions,
} from "@repo/app/shared/trace-comments/trace-comment-query";
import {
  assertTraceCommentMutationResult,
  assertTraceCommentWriteSupported,
  executeTraceCommentRetrySync,
  readTraceCommentCollection,
  TraceCommentCollectionMismatchError,
  type TraceCommentsDataSource,
} from "@repo/app/shared/trace-comments/trace-comments-data-source";
import { useTraceCommentsDataSource } from "@repo/app/shared/trace-comments/trace-comments-provider";
import { toast } from "@repo/design-system/components/ui/sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  markCreatedIds,
  mergeTraceCommentList,
  mergeTraceComments,
  pruneTombstonedComments,
  reconcileCreateMarkers,
  reconcileDeleteTombstones,
  removeTraceCommentOrReply,
  TRACE_COMMENT_DELETE_TOMBSTONE_TTL_MS,
} from "./trace-comments-merge";
import { TRACE_COMMENTS_READ_TIMEOUT_MS } from "./trace-comments-poll-cadence";
import { useTraceCommentsLiveUpdates } from "./use-trace-comments-live-updates";

// biome-ignore lint/performance/noBarrelFile: compatibility export for existing direct consumers.
export {
  traceCommentKeys,
  traceCommentsLiveQueryOptions,
} from "@repo/app/shared/trace-comments/trace-comment-query";

type UseTraceCommentsOptions = {
  target: TraceCommentTarget;
  collection?: BranchTraceCommentCollectionQuery;
  onJumpToRow: (row: number, flash: boolean) => void;
  active?: boolean;
  expandedWhenEmpty?: boolean;
  enabled?: boolean;
  includeThreadId?: string;
};

export function useTraceComments({
  target,
  collection,
  onJumpToRow,
  active = true,
  expandedWhenEmpty = true,
  enabled = true,
  includeThreadId,
}: UseTraceCommentsOptions) {
  const isLive = active && enabled;
  const dataSource = useTraceCommentsDataSource();
  const queryClient = useQueryClient();
  const [activeAnchor, setActiveAnchor] = useState<TraceTextAnchor | null>(
    null
  );
  const targetQueryKey = sharedTraceCommentKeys.target(
    dataSource.scope,
    target,
    collection
  );
  const queryKey = includeThreadId
    ? [...targetQueryKey, { includeThreadId }]
    : targetQueryKey;

  const deleteTombstonesRef = useRef<Map<string, number>>(new Map());

  const createMarkersRef = useRef<Map<string, number>>(new Map());

  const commentsQuery = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const read = await readTraceCommentCollection(
        dataSource,
        target,
        collection,
        {
          signal,
          timeoutMs: TRACE_COMMENTS_READ_TIMEOUT_MS,
          ...(includeThreadId ? { includeThreadId } : {}),
        }
      );
      if (read.rejectedCount > 0) {
        throw new TraceCommentCollectionMismatchError();
      }
      const incoming = read.comments;
      const tombstones = deleteTombstonesRef.current;
      const survivors = pruneTombstonedComments(incoming, tombstones);
      reconcileDeleteTombstones(incoming, tombstones);
      const cached = queryClient.getQueryData<TraceComment[]>(queryKey);
      if (!cached) {
        return survivors;
      }
      const markers = createMarkersRef.current;
      const merged = mergeTraceCommentList(cached, survivors, markers);
      reconcileCreateMarkers(survivors, markers);
      return merged;
    },
    enabled: enabled && Boolean(target.id),
    ...sharedTraceCommentsLiveQueryOptions,
  });
  const refetchTraceComments = commentsQuery.refetch;

  const loadedTargetRef = useRef<string | null>(null);
  const hasLoadedForTargetRef = useRef(false);
  if (loadedTargetRef.current !== queryKeyString(queryKey)) {
    loadedTargetRef.current = queryKeyString(queryKey);
    hasLoadedForTargetRef.current = false;
  }
  if (commentsQuery.isSuccess && commentsQuery.isFetchedAfterMount) {
    hasLoadedForTargetRef.current = true;
  }
  const hasLoadedComments = hasLoadedForTargetRef.current;

  const commentCount = commentsQuery.data?.length ?? 0;
  useTraceCommentsLiveUpdates({
    targetId: enabled ? target.id : "",
    queryIdentity: queryKeyString(queryKey),
    refetch: refetchTraceComments,
    dataLoadedAt: () =>
      queryClient.getQueryState(queryKey)?.dataUpdatedAt || undefined,
    active: isLive,
    expanded:
      isLive && (expandedWhenEmpty || (hasLoadedComments && commentCount > 0)),
  });

  const comments = useMemo(
    () => (commentsQuery.data ?? []).map(toTraceCommentItem),
    [commentsQuery.data]
  );

  const createMutation = useMutation({
    mutationFn: async (draft: TraceCommentDraft) => {
      assertTraceCommentWriteSupported(dataSource, target, collection);
      return assertTraceCommentMutationResult(
        await executeTraceCommentCreate(dataSource, target, draft, collection),
        target,
        collection
      );
    },
    onSuccess: (created) => {
      setActiveAnchor(created.anchor);
      markCreatedIds(createMarkersRef.current, [created.id]);
      queryClient.setQueryData<TraceComment[]>(queryKey, (current = []) =>
        mergeTraceComments(current, created)
      );
    },
    onError: () => {
      setActiveAnchor(null);
      toast.error("Failed to save trace comment. Please try again.");
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      commentId,
      update,
    }: {
      commentId: string;
      update: TraceCommentUpdate;
    }) => {
      assertTraceCommentWriteSupported(dataSource, target, collection);
      return executeTraceCommentUpdate(
        dataSource,
        target,
        commentId,
        update,
        collection
      ).then((comment) =>
        assertTraceCommentMutationResult(comment, target, collection)
      );
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<TraceComment[]>(queryKey, (current = []) =>
        mergeTraceComments(current, updated)
      );
    },
  });

  const replyMutation = useMutation({
    mutationFn: ({
      commentId,
      draft,
    }: {
      commentId: string;
      draft: TraceCommentReplyDraft;
    }) => {
      assertTraceCommentWriteSupported(dataSource, target, collection);
      return executeTraceCommentReply(
        dataSource,
        target,
        commentId,
        draft,
        collection
      ).then((comment) =>
        assertTraceCommentMutationResult(comment, target, collection)
      );
    },
    onSuccess: (updated) => {
      markCreatedIds(
        createMarkersRef.current,
        (updated.replies ?? []).map((reply) => reply.id)
      );
      queryClient.setQueryData<TraceComment[]>(queryKey, (current = []) =>
        mergeTraceComments(current, updated)
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (commentId: string) => {
      assertTraceCommentWriteSupported(dataSource, target, collection);
      return executeTraceCommentDelete(
        dataSource,
        target,
        commentId,
        collection
      );
    },
    onSuccess: (_deleted, commentId) => {
      deleteTombstonesRef.current.set(
        commentId,
        Date.now() + TRACE_COMMENT_DELETE_TOMBSTONE_TTL_MS
      );
      createMarkersRef.current.delete(commentId);
      queryClient.setQueryData<TraceComment[]>(queryKey, (current = []) =>
        removeTraceCommentOrReply(current, commentId)
      );
    },
  });

  const retrySyncMutation = useMutation({
    mutationFn: (commentId: string) => {
      assertTraceCommentWriteSupported(dataSource, target, collection);
      return executeTraceCommentRetrySync(
        dataSource,
        target,
        commentId,
        collection
      );
    },
    onSuccess: (refreshed) => {
      queryClient.setQueryData<TraceComment[]>(queryKey, (current = []) =>
        mergeTraceCommentList(current, refreshed, createMarkersRef.current)
      );
    },
    onError: () => {
      toast.error("Could not retry this comment. Please try again.");
    },
  });

  const submitTraceComment = useCallback(
    (draft: TraceCommentDraft, options?: { onSuccess?: () => void }) => {
      createMutation.mutate(draft, {
        onSuccess: () => options?.onSuccess?.(),
      });
    },
    [createMutation]
  );

  const jumpToTraceComment = useCallback(
    (row: number, flash = true, anchor?: TraceTextAnchor) => {
      if (anchor) {
        setActiveAnchor(anchor);
      }
      onJumpToRow(row, flash);
    },
    [onJumpToRow]
  );

  const updateTraceComment = useCallback(
    (commentId: string, update: TraceCommentUpdate) => {
      updateMutation.mutate({ commentId, update });
    },
    [updateMutation]
  );

  const replyToTraceComment = useCallback(
    (commentId: string, draft: TraceCommentReplyDraft) => {
      replyMutation.mutate({ commentId, draft });
    },
    [replyMutation]
  );

  const deleteTraceComment = useCallback(
    (commentId: string) => {
      deleteMutation.mutate(commentId);
    },
    [deleteMutation]
  );

  const canRetrySync = Boolean(dataSource.retrySync);
  const retrySyncMutate = retrySyncMutation.mutate;
  const retryTraceCommentSync = useMemo(
    () =>
      canRetrySync
        ? (commentId: string) => {
            retrySyncMutate(commentId);
          }
        : undefined,
    [canRetrySync, retrySyncMutate]
  );

  return {
    activeAnchor,
    comments,
    hasLoadedComments,
    isSyncing:
      commentsQuery.isFetching ||
      createMutation.isPending ||
      replyMutation.isPending ||
      updateMutation.isPending ||
      deleteMutation.isPending ||
      retrySyncMutation.isPending,
    deleteTraceComment,
    jumpToTraceComment,
    replyToTraceComment,
    retryTraceCommentSync,
    submitTraceComment,
    updateTraceComment,
  };
}

function toTraceCommentItem(comment: TraceComment): TraceCommentItem {
  const replies = comment.replies ?? [];
  return {
    ...comment,
    createdAtLabel: formatRelativeTimeOrFallback(comment.createdAt, {
      fallback: "Just now",
    }),
    replies: replies.map((reply) => ({
      ...reply,
      createdAtLabel: formatRelativeTimeOrFallback(reply.createdAt, {
        fallback: "Just now",
      }),
    })),
  };
}

function queryKeyString(queryKey: readonly unknown[]): string {
  return JSON.stringify(queryKey);
}

function executeTraceCommentCreate(
  dataSource: TraceCommentsDataSource,
  target: TraceCommentTarget,
  draft: TraceCommentDraft,
  collection?: BranchTraceCommentCollectionQuery
) {
  return collection === undefined
    ? dataSource.create(target, draft)
    : dataSource.create(target, draft, collection);
}

function executeTraceCommentUpdate(
  dataSource: TraceCommentsDataSource,
  target: TraceCommentTarget,
  commentId: string,
  update: TraceCommentUpdate,
  collection?: BranchTraceCommentCollectionQuery
) {
  return collection === undefined
    ? dataSource.update(target, commentId, update)
    : dataSource.update(target, commentId, update, collection);
}

function executeTraceCommentReply(
  dataSource: TraceCommentsDataSource,
  target: TraceCommentTarget,
  commentId: string,
  draft: TraceCommentReplyDraft,
  collection?: BranchTraceCommentCollectionQuery
) {
  return collection === undefined
    ? dataSource.reply(target, commentId, draft)
    : dataSource.reply(target, commentId, draft, collection);
}

function executeTraceCommentDelete(
  dataSource: TraceCommentsDataSource,
  target: TraceCommentTarget,
  commentId: string,
  collection?: BranchTraceCommentCollectionQuery
) {
  return collection === undefined
    ? dataSource.delete(target, commentId)
    : dataSource.delete(target, commentId, collection);
}
