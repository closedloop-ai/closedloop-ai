"use client";

import type { CollectionCapabilities } from "@repo/api/src/types/comment-capabilities";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import type { CommentThreadSignalData } from "@repo/realtime-contract/signals";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef } from "react";
import { useApiClient } from "../api/use-api-client";
import {
  type CommentsPaneLoadState,
  CommentsPaneLoadStatus,
} from "../components/comments/comments-pane-model";
import { traceCommentsLiveQueryOptions } from "../trace-comments/trace-comment-query";
import {
  type ArtifactCommentsCollection,
  type ArtifactCommentsTarget,
  artifactCommentKeys,
  createCommentRaceMarkers,
  mergeReloadedThreads,
  readArtifactCommentsCollection,
} from "./artifact-comments-cache";
import {
  createArtifactCommentsStore,
  refreshThread,
} from "./artifact-comments-store";
import { useCommentEventStream } from "./comment-event-stream";
import {
  type CommentsDataSource,
  createHttpCommentsDataSource,
} from "./comments-data-source";
import {
  type ArtifactCommentItemWrites,
  type ArtifactCommentWrites,
  useArtifactCommentWrites,
} from "./use-artifact-comment-writes";
import {
  type AttachmentPreviewUrl,
  useCommentAttachmentPreviews,
} from "./use-comment-attachment-previews";

export type UseArtifactCommentsOptions = {
  dataSource: CommentsDataSource;
  organizationId: string | null | undefined;
  enabled?: boolean;
};

export type ArtifactComments = {
  artifactId: string | null;
  capabilities: CollectionCapabilities | null;
  threads: readonly CommentThreadDto[];
  loadState: CommentsPaneLoadState;
  readFailed: boolean;
  pendingDraftKeys: readonly string[];
  onRetryLoad: () => void;
  attachmentPreviewUrl: AttachmentPreviewUrl;
} & ArtifactCommentWrites &
  ArtifactCommentItemWrites;

const NO_THREADS: readonly CommentThreadDto[] = [];

export function useHttpCommentsDataSource(): CommentsDataSource {
  const api = useApiClient();
  return useMemo(() => createHttpCommentsDataSource(api), [api]);
}

export function useArtifactComments(
  target: ArtifactCommentsTarget,
  { dataSource, organizationId, enabled = true }: UseArtifactCommentsOptions
): ArtifactComments {
  const queryClient = useQueryClient();
  const { id, surface } = target;
  const stableTarget = useMemo<ArtifactCommentsTarget>(
    () => (surface ? { id, surface } : { id }),
    [id, surface]
  );
  const queryKey = artifactCommentKeys.target(stableTarget);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the target on purpose.
  const markers = useMemo(() => createCommentRaceMarkers(), [stableTarget]);
  const store = useMemo(
    () => createArtifactCommentsStore(queryClient, stableTarget, markers),
    [markers, queryClient, stableTarget]
  );

  const query = useQuery({
    ...traceCommentsLiveQueryOptions,
    queryKey,
    queryFn: async ({ signal }): Promise<ArtifactCommentsCollection> => {
      const read = await readArtifactCommentsCollection(
        dataSource,
        stableTarget,
        signal
      );
      const held = store.held();
      return held
        ? {
            ...read,
            threads: mergeReloadedThreads(
              held.threads,
              read.threads,
              markers,
              Date.now()
            ),
          }
        : read;
    },
    enabled,
  });
  const { refetch } = query;
  const artifactId = query.data?.artifactId ?? null;

  const inFlightRevisions = useRef(new Map<string, number>());
  const onThreadSignal = useCallback(
    ({ threadId, threadRevision }: CommentThreadSignalData) => {
      const held = store.held();
      if (!held) {
        refetch().catch(() => undefined);
        return;
      }
      const heldRevision = held.threads.find(
        (thread) => thread.id === threadId
      )?.revision;
      const requested = inFlightRevisions.current.get(threadId);
      if (
        (heldRevision !== undefined && heldRevision >= threadRevision) ||
        (requested !== undefined && requested >= threadRevision)
      ) {
        return;
      }
      inFlightRevisions.current.set(threadId, threadRevision);
      refreshThread(dataSource, store, threadId)
        .catch(() => refetch())
        .catch(() => undefined)
        .finally(() => {
          if (inFlightRevisions.current.get(threadId) === threadRevision) {
            inFlightRevisions.current.delete(threadId);
          }
        });
    },
    [dataSource, refetch, store]
  );

  useCommentEventStream({
    organizationId,
    artifactId,
    onThreadSignal,
    onResync: () => {
      refetch().catch(() => undefined);
    },
    dataLoadedAt: () =>
      queryClient.getQueryState(queryKey)?.dataUpdatedAt || undefined,
    poll: async () => {
      if (enabled) {
        await refetch({ cancelRefetch: false, throwOnError: true });
      }
    },
  });

  const { writes, pendingKeys } = useArtifactCommentWrites({
    dataSource,
    store,
    target: stableTarget,
    artifactId,
  });

  const threads = query.data?.threads ?? NO_THREADS;
  const attachmentPreviewUrl = useCommentAttachmentPreviews({
    artifactId,
    dataSource,
    enabled,
    threads,
  });

  return {
    artifactId,
    capabilities: query.data?.capabilities ?? null,
    threads,
    loadState: loadStateOf(query),
    readFailed: query.isError,
    pendingDraftKeys: pendingKeys,
    onRetryLoad: () => {
      refetch().catch(() => undefined);
    },
    attachmentPreviewUrl,
    ...writes,
  };
}

function loadStateOf(query: {
  data: unknown;
  isError: boolean;
}): CommentsPaneLoadState {
  if (query.data !== undefined) {
    return { status: CommentsPaneLoadStatus.Ready };
  }
  return query.isError
    ? { status: CommentsPaneLoadStatus.Error }
    : { status: CommentsPaneLoadStatus.Loading };
}

export const NO_COLLECTION_CAPABILITIES: CollectionCapabilities = {
  anchorKinds: [],
  attach: false,
  commentKinds: [],
  createThread: false,
  delete: false,
  edit: false,
  linkOut: false,
  mention: false,
  react: false,
  reopen: false,
  reply: false,
  resolve: false,
  retrySync: false,
};
