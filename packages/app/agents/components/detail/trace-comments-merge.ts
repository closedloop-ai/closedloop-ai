import type { TraceComment } from "@repo/api/src/types/comment";
import {
  parseTimestampMs,
  sortByCreatedAtThenId,
} from "@repo/app/shared/comments/comment-sort";
import { TRACE_COMMENTS_READ_TIMEOUT_MS } from "./trace-comments-poll-cadence";

export const TRACE_COMMENT_DELETE_TOMBSTONE_TTL_MS =
  TRACE_COMMENTS_READ_TIMEOUT_MS * 1.5;

export const TRACE_COMMENT_CREATE_MARKER_TTL_MS =
  TRACE_COMMENTS_READ_TIMEOUT_MS * 1.5;

export function mergeTraceComments(
  current: readonly TraceComment[],
  incoming: TraceComment
): TraceComment[] {
  const existing = current.find((item) => item.id === incoming.id);
  const winner = existing ? pickFresherComment(existing, incoming) : incoming;
  const withoutDuplicate = current.filter((item) => item.id !== incoming.id);
  return sortByCreatedAtThenId([...withoutDuplicate, winner]);
}

export function mergeTraceCommentList(
  current: readonly TraceComment[],
  incoming: readonly TraceComment[],
  createMarkers?: ReadonlyMap<string, number>
): TraceComment[] {
  const currentById = new Map(current.map((comment) => [comment.id, comment]));
  const incomingIds = new Set(incoming.map((comment) => comment.id));
  const merged = incoming.map((comment) => {
    const existing = currentById.get(comment.id);
    const winner = existing ? pickFresherComment(existing, comment) : comment;
    return existing
      ? preserveMarkedReplies(existing, winner, createMarkers)
      : winner;
  });
  const preserved = current.filter(
    (comment) =>
      !incomingIds.has(comment.id) &&
      isCreateMarkerActive(createMarkers, comment.id)
  );
  return sortByCreatedAtThenId([...merged, ...preserved]);
}

function preserveMarkedReplies(
  cached: TraceComment,
  winner: TraceComment,
  createMarkers?: ReadonlyMap<string, number>
): TraceComment {
  const winnerReplyIds = new Set(
    (winner.replies ?? []).map((reply) => reply.id)
  );
  const markedMissing = (cached.replies ?? []).filter(
    (reply) =>
      !winnerReplyIds.has(reply.id) &&
      isCreateMarkerActive(createMarkers, reply.id)
  );
  if (markedMissing.length === 0) {
    return winner;
  }
  return {
    ...winner,
    replies: [...(winner.replies ?? []), ...markedMissing],
  };
}

function pickFresherComment(
  existing: TraceComment,
  incoming: TraceComment
): TraceComment {
  return traceCommentThreadFreshnessMs(incoming) >=
    traceCommentThreadFreshnessMs(existing)
    ? incoming
    : existing;
}

function traceCommentUpdatedAtMs(comment: TraceComment): number {
  return parseTimestampMs(comment.updatedAt ?? comment.createdAt);
}

function traceCommentThreadFreshnessMs(comment: TraceComment): number {
  let newest = traceCommentUpdatedAtMs(comment);
  for (const reply of comment.replies ?? []) {
    const replyMs = parseTimestampMs(reply.updatedAt ?? reply.createdAt);
    if (replyMs > newest) {
      newest = replyMs;
    }
  }
  return newest;
}

export function pruneTombstonedComments(
  incoming: readonly TraceComment[],
  tombstones: ReadonlyMap<string, number>
): TraceComment[] {
  if (tombstones.size === 0) {
    return [...incoming];
  }
  const now = Date.now();
  const isActive = (id: string): boolean => {
    const expiresAt = tombstones.get(id);
    return expiresAt !== undefined && expiresAt > now;
  };
  return incoming
    .filter((comment) => !isActive(comment.id))
    .map((comment) => ({
      ...comment,
      replies: (comment.replies ?? []).filter((reply) => !isActive(reply.id)),
    }));
}

export function reconcileDeleteTombstones(
  incoming: readonly TraceComment[],
  tombstones: Map<string, number>
): void {
  if (tombstones.size === 0) {
    return;
  }
  const presentIds = new Set<string>();
  for (const comment of incoming) {
    presentIds.add(comment.id);
    for (const reply of comment.replies ?? []) {
      presentIds.add(reply.id);
    }
  }
  const now = Date.now();
  for (const [id, expiresAt] of tombstones) {
    if (!presentIds.has(id) || expiresAt <= now) {
      tombstones.delete(id);
    }
  }
}

export function markCreatedIds(
  markers: Map<string, number>,
  ids: string[]
): void {
  const expiresAt = Date.now() + TRACE_COMMENT_CREATE_MARKER_TTL_MS;
  for (const id of ids) {
    markers.set(id, expiresAt);
  }
}

function isCreateMarkerActive(
  markers: ReadonlyMap<string, number> | undefined,
  id: string
): boolean {
  if (!markers) {
    return false;
  }
  const expiresAt = markers.get(id);
  return expiresAt !== undefined && expiresAt > Date.now();
}

export function reconcileCreateMarkers(
  incoming: readonly TraceComment[],
  markers: Map<string, number>
): void {
  if (markers.size === 0) {
    return;
  }
  const presentIds = new Set<string>();
  for (const comment of incoming) {
    presentIds.add(comment.id);
    for (const reply of comment.replies ?? []) {
      presentIds.add(reply.id);
    }
  }
  const now = Date.now();
  for (const [id, expiresAt] of markers) {
    if (presentIds.has(id) || expiresAt <= now) {
      markers.delete(id);
    }
  }
}

export function removeTraceCommentOrReply(
  current: readonly TraceComment[],
  commentId: string
): TraceComment[] {
  return current
    .filter((comment) => comment.id !== commentId)
    .map((comment) => ({
      ...comment,
      replies: (comment.replies ?? []).filter(
        (reply) => reply.id !== commentId
      ),
    }));
}
