import type { CommentSurface } from "@repo/api/src/types/comment";
import type { CollectionCapabilities } from "@repo/api/src/types/comment-capabilities";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { POLL_BACKOFF } from "@repo/realtime-client/poll";
import type { CommentsDataSource } from "./comments-data-source";

export type ArtifactCommentsTarget = {
  id: string;
  surface?: CommentSurface;
};

export type ArtifactCommentsCollection = {
  artifactId: string | null;
  capabilities: CollectionCapabilities;
  threads: CommentThreadDto[];
};

export const artifactCommentKeys = {
  all: ["artifact-comments"] as const,
  target: (target: ArtifactCommentsTarget) =>
    [
      ...artifactCommentKeys.all,
      target.id,
      target.surface ?? "all-surfaces",
    ] as const,
};

export const COMMENT_RACE_MARKER_TTL_MS = POLL_BACKOFF.minMs * 3;

export class CommentsCursorLoopError extends Error {
  constructor() {
    super("The comments list repeated a page cursor.");
    this.name = "CommentsCursorLoopError";
  }
}

export async function readArtifactCommentsCollection(
  dataSource: CommentsDataSource,
  target: ArtifactCommentsTarget,
  signal?: AbortSignal
): Promise<ArtifactCommentsCollection> {
  const readPage = (cursor?: string) =>
    dataSource.list(target.id, {
      ...(target.surface ? { surface: target.surface } : {}),
      ...(cursor ? { cursor } : {}),
      ...(signal ? { signal } : {}),
    });
  const first = await readPage();
  const threads = [...first.threads];
  const seen = new Set<string>();
  let cursor = first.nextCursor;
  while (cursor !== null) {
    if (seen.has(cursor)) {
      throw new CommentsCursorLoopError();
    }
    seen.add(cursor);
    const page = await readPage(cursor);
    threads.push(...page.threads);
    cursor = page.nextCursor;
  }
  return {
    artifactId: first.artifactId ?? threads[0]?.artifactId ?? null,
    capabilities: first.capabilities,
    threads,
  };
}

export function threadBelongsToTarget(
  thread: CommentThreadDto,
  target: ArtifactCommentsTarget
): boolean {
  return target.surface === undefined || thread.surface === target.surface;
}

export function upsertThread(
  threads: readonly CommentThreadDto[],
  incoming: CommentThreadDto
): CommentThreadDto[] {
  const held = threads.find((thread) => thread.id === incoming.id);
  if (held && held.revision > incoming.revision) {
    return [...threads];
  }
  return sortThreads([
    ...threads.filter((thread) => thread.id !== incoming.id),
    incoming,
  ]);
}

export function removeThread(
  threads: readonly CommentThreadDto[],
  threadId: string
): CommentThreadDto[] {
  return threads.filter((thread) => thread.id !== threadId);
}

export type CommentRaceMarkers = {
  created: Map<string, number>;
  removed: Map<string, number>;
};

export function createCommentRaceMarkers(): CommentRaceMarkers {
  return { created: new Map(), removed: new Map() };
}

export function markThread(
  markers: Map<string, number>,
  threadId: string,
  now: number
): void {
  markers.set(threadId, now);
}

export function mergeReloadedThreads(
  held: readonly CommentThreadDto[],
  reloaded: readonly CommentThreadDto[],
  markers: CommentRaceMarkers,
  now: number
): CommentThreadDto[] {
  const reloadedIds = new Set(reloaded.map((thread) => thread.id));
  expireMarkers(markers.created, now, (id) => reloadedIds.has(id));
  expireMarkers(markers.removed, now, () => false);
  const heldById = new Map(held.map((thread) => [thread.id, thread]));
  const merged = reloaded
    .filter((thread) => !markers.removed.has(thread.id))
    .map((thread) => {
      const current = heldById.get(thread.id);
      return current && current.revision > thread.revision ? current : thread;
    });
  const kept = held.filter(
    (thread) => !reloadedIds.has(thread.id) && markers.created.has(thread.id)
  );
  return sortThreads([...merged, ...kept]);
}

function expireMarkers(
  markers: Map<string, number>,
  now: number,
  caughtUp: (id: string) => boolean
): void {
  for (const [id, markedAt] of markers) {
    if (markedAt + COMMENT_RACE_MARKER_TTL_MS <= now || caughtUp(id)) {
      markers.delete(id);
    }
  }
}

function sortThreads(threads: CommentThreadDto[]): CommentThreadDto[] {
  return threads.sort((a, b) => {
    const left = createdAtKey(a);
    const right = createdAtKey(b);
    if (left !== right) {
      return left < right ? -1 : 1;
    }
    if (a.id === b.id) {
      return 0;
    }
    return a.id < b.id ? -1 : 1;
  });
}

function createdAtKey(thread: CommentThreadDto): number {
  const time = Date.parse(thread.createdAt);
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

export function removedSince(
  markers: CommentRaceMarkers,
  threadId: string,
  since: number
): boolean {
  const removedAt = markers.removed.get(threadId);
  return removedAt !== undefined && removedAt >= since;
}
