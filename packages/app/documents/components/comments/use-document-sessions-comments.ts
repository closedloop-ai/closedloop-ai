"use client";

import {
  CommentTargetType,
  type TraceTextAnchor,
} from "@repo/api/src/types/comment";
import type {
  RenderedSessions,
  SessionsTimelineCommentProps,
  TraceCommentDraftTarget,
} from "@repo/app/shared/components/comments/sessions/comments-scope-model";
import { useCommentsPaneDrafts } from "@repo/app/shared/components/comments/use-comments-pane-drafts";
import {
  CommentsPaneOpenKey,
  showCommentsPaneTransiently,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { useCallback, useMemo, useState } from "react";

export type DocumentSessionsTimelineComments =
  Required<SessionsTimelineCommentProps>;

export function useDocumentSessionsComments(
  documentId: string,
  activeTab: ArtifactDetailTab
) {
  const onSessions = activeTab === ArtifactDetailTab.Sessions;
  const [state, setState] = useState(() =>
    initialState(documentId, onSessions)
  );
  if (state.documentId !== documentId) {
    setState(initialState(documentId, onSessions));
  } else if (onSessions && !state.visited) {
    setState({ ...state, visited: true });
  }
  const current =
    state.documentId === documentId
      ? state
      : initialState(documentId, onSessions);
  const drafts = useCommentsPaneDrafts(`${documentId}:sessions`);
  const onComposerTargetChange = useCallback(
    (composerTarget: TraceCommentDraftTarget | null) => {
      setState((previous) => ({ ...previous, composerTarget }));
      if (composerTarget) {
        showCommentsPaneTransiently(CommentsPaneOpenKey.DocumentSessions);
      }
    },
    []
  );
  const onRenderedSessionsChange = useCallback(
    (renderedSessions: RenderedSessions) =>
      setState((previous) => ({ ...previous, renderedSessions })),
    []
  );
  const onRevealTraceAnchor = useCallback(
    (pendingJumpAnchor: TraceTextAnchor) =>
      setState((previous) => ({ ...previous, pendingJumpAnchor })),
    []
  );
  const timeline = useMemo<DocumentSessionsTimelineComments>(
    () => ({
      fallbackCommentTarget: {
        target: { type: CommentTargetType.Document, id: documentId },
      },
      onComposerTargetChange,
      onRenderedSessionsChange,
      pendingJumpAnchor: current.pendingJumpAnchor,
    }),
    [
      current.pendingJumpAnchor,
      documentId,
      onComposerTargetChange,
      onRenderedSessionsChange,
    ]
  );
  return {
    composerTarget: current.composerTarget,
    drafts,
    onRevealTraceAnchor,
    renderedSessions: current.renderedSessions,
    timeline,
    visited: current.visited || onSessions,
  };
}

function initialState(
  documentId: string,
  visited: boolean
): {
  documentId: string;
  composerTarget: TraceCommentDraftTarget | null;
  pendingJumpAnchor: TraceTextAnchor | null;
  renderedSessions: RenderedSessions;
  visited: boolean;
} {
  return {
    composerTarget: null,
    documentId,
    pendingJumpAnchor: null,
    renderedSessions: { coverageNote: null, sessionIds: [] },
    visited,
  };
}
