import {
  type BranchTraceCommentCollectionQuery,
  CommentTargetType,
  type TraceCommentTarget,
  type TraceTextAnchor,
} from "@repo/api/src/types/comment";

export type LabeledTraceAnchor = {
  id: string;
  label: string;
  trace: TraceTextAnchor;
};

export type TraceCommentRouting = {
  collectionQuery?: BranchTraceCommentCollectionQuery;
  target: TraceCommentTarget;
};

export type TraceCommentDraftTarget = TraceCommentRouting & {
  anchor: LabeledTraceAnchor;
};

export type RenderedSessions = {
  coverageNote: string | null;
  sessionIds: readonly string[];
};

export type SessionsTimelineComposerTargetProps =
  | {
      onComposerTargetChange: (target: TraceCommentDraftTarget | null) => void;
      fallbackCommentTarget: TraceCommentRouting;
    }
  | { onComposerTargetChange?: undefined; fallbackCommentTarget?: undefined };

export type SessionsTimelineRailProps = {
  onRenderedSessionsChange?: (value: RenderedSessions) => void;
  pendingJumpAnchor?: TraceTextAnchor | null;
};

export type SessionsTimelineCommentProps = SessionsTimelineComposerTargetProps &
  SessionsTimelineRailProps;

export const COMMENTS_READ_CONCURRENCY = 4;

export const SESSION_COMMENTS_CHANNEL_BUDGET = 50;

export function traceCommentDraftTarget(
  anchor: TraceTextAnchor,
  renderedSessionId: string | null | undefined,
  fallback: TraceCommentRouting
): TraceCommentDraftTarget {
  return {
    anchor: {
      id: `${anchor.traceId}:${anchor.turnId}:${anchor.row}:${anchor.startOffset}:${anchor.endOffset}`,
      label: anchor.selectedText,
      trace: anchor,
    },
    ...(renderedSessionId
      ? { target: { type: CommentTargetType.Session, id: renderedSessionId } }
      : fallback),
  };
}
