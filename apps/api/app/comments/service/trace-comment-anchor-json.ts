import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import {
  COMMENT_ANCHOR_SCHEMA_VERSION,
  type CommentAnchor,
  type CommentAnchorTrace,
  parseStoredCommentAnchor,
  StoredCommentAnchorReadStatus,
  toStoredCommentAnchor,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import type { Prisma } from "@repo/database";
import {
  CommentDataInvalidReason,
  reportCommentDataInvalid,
} from "@/app/comments/comment-data-invalid";

export function traceTextAnchorToJsonObject(
  anchor: TraceTextAnchor
): Prisma.InputJsonObject {
  const actor = anchor.actor;
  const total = {
    traceId: anchor.traceId,
    turnId: anchor.turnId,
    row: anchor.row,
    selectedText: anchor.selectedText,
    sourceText: anchor.sourceText,
    startOffset: anchor.startOffset,
    endOffset: anchor.endOffset,
    sessionId: anchor.sessionId,
    actor:
      actor === null || actor === undefined
        ? actor
        : ({ name: actor.name, human: actor.human } satisfies Record<
            keyof NonNullable<TraceTextAnchor["actor"]>,
            unknown
          >),
  } satisfies Record<keyof TraceTextAnchor, unknown>;

  const { sessionId, actor: actorJson, ...required } = total;
  return {
    ...required,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(actorJson === undefined ? {} : { actor: actorJson }),
  } satisfies Prisma.InputJsonObject;
}

export function traceTextAnchorToStoredJson(
  anchor: TraceTextAnchor
): Prisma.InputJsonObject {
  return {
    v: COMMENT_ANCHOR_SCHEMA_VERSION,
    kind: CommentAnchorKind.Trace,
    ...traceTextAnchorToJsonObject(anchor),
  };
}

export function commentAnchorToStoredJson(
  anchor: CommentAnchor
): Prisma.InputJsonObject {
  if (anchor.kind === CommentAnchorKind.Trace) {
    const { kind: _kind, ...trace } = anchor;
    return traceTextAnchorToStoredJson(trace);
  }
  return toStoredCommentAnchor(anchor);
}

type StoredTraceTextAnchorRead =
  | { ok: true; anchor: TraceTextAnchor }
  | { ok: false; reason: CommentDataInvalidReason };

export function readStoredTraceTextAnchor(
  value: unknown,
  thread: { organizationId: string; threadId: string }
): TraceTextAnchor | null {
  const read = parseStoredTraceTextAnchor(value);
  if (read.ok) {
    return read.anchor;
  }
  reportAnchorFailureOnce(read.reason, thread);
  return null;
}

export function readStoredCommentAnchor(
  value: unknown,
  thread: { organizationId: string; threadId: string }
): CommentAnchor | null | undefined {
  const read = parseStoredCommentAnchor(value);
  if (read.status === StoredCommentAnchorReadStatus.Valid) {
    return read.anchor;
  }
  if (read.status === StoredCommentAnchorReadStatus.Absent) {
    reportAnchorFailureOnce(CommentDataInvalidReason.AnchorMissing, thread);
    return null;
  }
  reportAnchorFailureOnce(CommentDataInvalidReason.AnchorUnparseable, thread);
  return undefined;
}

export function resetReportedTraceAnchorFailures(): void {
  reportedAnchorFailures.clear();
}

const REPORTED_ANCHOR_FAILURES_CAP = 1000;
const reportedAnchorFailures = new Set<string>();

function reportAnchorFailureOnce(
  reason: CommentDataInvalidReason,
  thread: { organizationId: string; threadId: string }
): void {
  const key = `${reason}:${thread.threadId}`;
  if (reportedAnchorFailures.has(key)) {
    return;
  }
  if (reportedAnchorFailures.size >= REPORTED_ANCHOR_FAILURES_CAP) {
    reportedAnchorFailures.clear();
  }
  reportedAnchorFailures.add(key);
  reportCommentDataInvalid({ reason, ...thread });
}

function parseStoredTraceTextAnchor(value: unknown): StoredTraceTextAnchorRead {
  const read = parseStoredCommentAnchor(value);
  if (read.status === StoredCommentAnchorReadStatus.Absent) {
    return { ok: false, reason: CommentDataInvalidReason.AnchorMissing };
  }
  if (
    read.status === StoredCommentAnchorReadStatus.Valid &&
    read.anchor.kind === CommentAnchorKind.Trace
  ) {
    return { ok: true, anchor: commentAnchorToTraceTextAnchor(read.anchor) };
  }
  return { ok: false, reason: CommentDataInvalidReason.AnchorUnparseable };
}

function commentAnchorToTraceTextAnchor(
  anchor: CommentAnchorTrace
): TraceTextAnchor {
  const actor = anchor.actor;
  const total = {
    traceId: anchor.traceId,
    turnId: anchor.turnId,
    row: anchor.row,
    selectedText: anchor.selectedText,
    sourceText: anchor.sourceText,
    startOffset: anchor.startOffset,
    endOffset: anchor.endOffset,
    sessionId: anchor.sessionId,
    actor:
      actor === null || actor === undefined
        ? actor
        : ({ name: actor.name, human: actor.human } satisfies Record<
            keyof NonNullable<TraceTextAnchor["actor"]>,
            unknown
          >),
  } satisfies Record<keyof TraceTextAnchor, unknown>;

  const { sessionId, actor: actorValue, ...required } = total;
  return {
    ...required,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(actorValue === undefined ? {} : { actor: actorValue }),
  };
}
