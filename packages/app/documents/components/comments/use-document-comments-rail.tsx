"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { CommentsPaneToggle } from "@repo/app/shared/components/comments/comments-pane-toggle";
import {
  CommentsPaneOpenKey,
  showCommentsPaneTransiently,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { type ReactNode, useCallback, useEffect, useRef } from "react";
import { DocumentArtifactCommentsPane } from "./document-artifact-comments-pane";
import { documentCommentsPaneKeysForTab } from "./document-comments-model";
import { DocumentSessionsCommentsPane } from "./document-sessions-comments-pane";
import {
  type DocumentSessionsTimelineComments,
  useDocumentSessionsComments,
} from "./use-document-sessions-comments";
import { useDocumentSessionsCommentsRead } from "./use-document-sessions-comments-read";

export type DocumentCommentsRail = {
  pane: ReactNode;
  sessionsSources: ReactNode;
  sessionsTimeline: DocumentSessionsTimelineComments;
  toggle: ReactNode;
  showComments: () => void;
  revealOnTab: (() => void) | null;
};

export function useDocumentCommentsRail({
  activeTab,
  commentThreadId,
  currentVersion,
  document,
  selectTabThenReveal,
}: Readonly<{
  activeTab: ArtifactDetailTab;
  commentThreadId: string | undefined;
  currentVersion: number;
  document: Pick<DocumentDetail, "id" | "latestVersion">;
  selectTabThenReveal: (tab: ArtifactDetailTab, reveal: () => void) => void;
}>): DocumentCommentsRail {
  const toggleRef = useRef<HTMLButtonElement>(null);
  const sessions = useDocumentSessionsComments(document.id, activeTab);
  const sessionsRead = useDocumentSessionsCommentsRead({
    active: sessions.visited,
    documentId: document.id,
    renderedSessionIds: sessions.renderedSessions.sessionIds,
  });
  const keys = documentCommentsPaneKeysForTab(activeTab);
  const showComments = useCallback(
    () => showCommentsPaneTransiently(CommentsPaneOpenKey.DocumentArtifact),
    []
  );
  const openKey = keys?.open;
  const revealOnTab = useCallback(() => {
    if (openKey) {
      showCommentsPaneTransiently(openKey);
    }
  }, [openKey]);
  let pane: ReactNode = null;
  if (activeTab === ArtifactDetailTab.Artifact) {
    pane = (
      <DocumentArtifactCommentsPane
        currentVersion={currentVersion}
        document={document}
        returnFocusRef={toggleRef}
      />
    );
  } else if (activeTab === ArtifactDetailTab.Sessions) {
    pane = (
      <DocumentSessionsCommentsPane
        addressedThreadId={commentThreadId}
        composerTarget={sessions.composerTarget}
        coverageNote={sessions.renderedSessions.coverageNote}
        documentId={document.id}
        drafts={sessions.drafts}
        onRevealTraceAnchor={sessions.onRevealTraceAnchor}
        read={sessionsRead.read}
        returnFocusRef={toggleRef}
        selectTabThenReveal={selectTabThenReveal}
      />
    );
  }
  return {
    pane,
    sessionsSources: sessionsRead.sources,
    sessionsTimeline: sessions.timeline,
    toggle: (
      <CommentsPaneToggle
        openKey={openKey ?? CommentsPaneOpenKey.DocumentArtifact}
        paneOnTab={keys !== null}
        toggleRef={toggleRef}
      />
    ),
    showComments,
    revealOnTab: openKey ? revealOnTab : null,
  };
}

export function useCommentLinkRailReveal({
  activeTab,
  commentThreadId,
  reveal,
}: Readonly<{
  activeTab: ArtifactDetailTab;
  commentThreadId: string | undefined;
  reveal: (() => void) | null;
}>): void {
  const lastResolvedRef = useRef<string | null>(null);
  useEffect(() => {
    if (activeTab === ArtifactDetailTab.Activity) {
      lastResolvedRef.current = null;
      return;
    }
    if (
      commentThreadId === undefined ||
      reveal === null ||
      lastResolvedRef.current === commentThreadId
    ) {
      return;
    }
    lastResolvedRef.current = commentThreadId;
    reveal();
  }, [activeTab, commentThreadId, reveal]);
}
