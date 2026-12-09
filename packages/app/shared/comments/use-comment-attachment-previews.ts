import {
  InlineImageResolveSkipReason,
  isImageMimeType,
} from "@repo/api/src/types/attachment";
import type { ResolvedCommentAttachmentImages } from "@repo/api/src/types/comment-attachment-transfer";
import type {
  CommentAttachmentDto,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import {
  keepPreviousData,
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { CommentsDataSource } from "./comments-data-source";

export type AttachmentPreviewUrl = (
  attachment: CommentAttachmentDto
) => string | undefined;

type PreviewEntry = {
  url: string | undefined;
  refreshAt: number | null;
};

type ResolvedPreviews = {
  entries: ReadonlyMap<string, PreviewEntry>;
  refreshAt: number | null;
};

export function useCommentAttachmentPreviews({
  artifactId,
  dataSource,
  enabled,
  threads,
}: {
  artifactId: string | null;
  dataSource: CommentsDataSource;
  enabled: boolean;
  threads: readonly CommentThreadDto[];
}): AttachmentPreviewUrl {
  const queryClient = useQueryClient();
  const imageIds = useMemo(() => imageAttachmentIds(threads), [threads]);
  const { data, isError } = useQuery({
    queryKey: commentAttachmentPreviewKeys.images(artifactId, imageIds),
    queryFn: (): Promise<ResolvedPreviews> =>
      artifactId === null
        ? Promise.resolve(previewsOf(new Map()))
        : resolveDuePreviews({
            artifactId,
            dataSource,
            imageIds,
            held: heldPreviewEntries(queryClient, artifactId),
          }),
    enabled: enabled && artifactId !== null && imageIds.length > 0,
    placeholderData: keepPreviousData,
    staleTime: (query) =>
      previewRefreshDelay(query.state.data, query.state.dataUpdatedAt),
    refetchInterval: (query) => {
      if (query.state.status === "error") {
        return false;
      }
      const delay = previewRefreshDelay(
        query.state.data,
        query.state.dataUpdatedAt
      );
      return Number.isFinite(delay) ? delay : false;
    },
  });
  const shown = useMemo(
    () =>
      data === undefined && isError && artifactId !== null
        ? heldPreviewEntries(queryClient, artifactId)
        : data?.entries,
    [artifactId, data, isError, queryClient]
  );
  return useCallback(
    (attachment: CommentAttachmentDto) => shown?.get(attachment.id)?.url,
    [shown]
  );
}

export const commentAttachmentPreviewKeys = {
  all: ["comment-attachment-previews"] as const,
  artifact: (artifactId: string | null) =>
    [...commentAttachmentPreviewKeys.all, artifactId] as const,
  images: (artifactId: string | null, attachmentIds: readonly string[]) =>
    [
      ...commentAttachmentPreviewKeys.artifact(artifactId),
      attachmentIds,
    ] as const,
};

export function previewRefreshDelay(
  previews: ResolvedPreviews | undefined,
  now: number
): number {
  if (!previews || previews.refreshAt === null) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(MIN_PREVIEW_REFRESH_MS, previews.refreshAt - now);
}

export function previewEntries(
  response: ResolvedCommentAttachmentImages,
  held: ReadonlyMap<string, PreviewEntry>,
  now: number
): Map<string, PreviewEntry> {
  const entries = new Map<string, PreviewEntry>();
  for (const image of response.images) {
    const expiresAt = Date.parse(image.expiresAt);
    entries.set(image.attachmentId, {
      url: image.url,
      refreshAt: Number.isFinite(expiresAt)
        ? expiresAt - PREVIEW_EXPIRY_MARGIN_MS
        : null,
    });
  }
  for (const skipped of response.skipped) {
    entries.set(
      skipped.attachmentId,
      skipped.reason === InlineImageResolveSkipReason.SigningFailed
        ? {
            url: held.get(skipped.attachmentId)?.url,
            refreshAt: now + SIGNING_FAILED_RETRY_MS,
          }
        : { url: undefined, refreshAt: null }
    );
  }
  return entries;
}

export function previewsOf(
  entries: ReadonlyMap<string, PreviewEntry>
): ResolvedPreviews {
  let refreshAt = Number.POSITIVE_INFINITY;
  for (const entry of entries.values()) {
    if (entry.refreshAt !== null) {
      refreshAt = Math.min(refreshAt, entry.refreshAt);
    }
  }
  return {
    entries,
    refreshAt: Number.isFinite(refreshAt) ? refreshAt : null,
  };
}

const PREVIEW_EXPIRY_MARGIN_MS = 5 * 60 * 1000;
const MIN_PREVIEW_REFRESH_MS = 30 * 1000;
const SIGNING_FAILED_RETRY_MS = 60 * 1000;

async function resolveDuePreviews({
  artifactId,
  dataSource,
  imageIds,
  held,
}: {
  artifactId: string;
  dataSource: CommentsDataSource;
  imageIds: readonly string[];
  held: ReadonlyMap<string, PreviewEntry>;
}): Promise<ResolvedPreviews> {
  const now = Date.now();
  const dueIds = imageIds.filter((id) => isDue(held.get(id), now));
  const fresh =
    dueIds.length > 0
      ? previewEntries(
          await dataSource.resolveAttachmentImages(artifactId, dueIds),
          held,
          now
        )
      : new Map<string, PreviewEntry>();
  const entries = new Map<string, PreviewEntry>();
  for (const id of imageIds) {
    const entry = fresh.get(id) ?? held.get(id);
    if (entry) {
      entries.set(id, entry);
    }
  }
  return previewsOf(entries);
}

function heldPreviewEntries(
  queryClient: QueryClient,
  artifactId: string
): Map<string, PreviewEntry> {
  const held = new Map<string, PreviewEntry>();
  const cached = queryClient.getQueriesData<ResolvedPreviews>({
    queryKey: commentAttachmentPreviewKeys.artifact(artifactId),
  });
  for (const [, previews] of cached) {
    for (const [id, entry] of previews?.entries ?? []) {
      if (lastsLonger(entry, held.get(id))) {
        held.set(id, entry);
      }
    }
  }
  return held;
}

function lastsLonger(
  entry: PreviewEntry,
  current: PreviewEntry | undefined
): boolean {
  if (!current) {
    return true;
  }
  return (
    (entry.refreshAt ?? Number.POSITIVE_INFINITY) >
    (current.refreshAt ?? Number.POSITIVE_INFINITY)
  );
}

function isDue(entry: PreviewEntry | undefined, now: number): boolean {
  if (!entry) {
    return true;
  }
  return (
    entry.refreshAt !== null && entry.refreshAt - now <= MIN_PREVIEW_REFRESH_MS
  );
}

function imageAttachmentIds(threads: readonly CommentThreadDto[]): string[] {
  const ids = new Set<string>();
  for (const thread of threads) {
    for (const comment of thread.comments) {
      for (const attachment of comment.attachments ?? []) {
        if (attachment.mimeType && isImageMimeType(attachment.mimeType)) {
          ids.add(attachment.id);
        }
      }
    }
  }
  return [...ids].sort();
}
