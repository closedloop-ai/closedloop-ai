"use client";

import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import { CommentsPane } from "@repo/app/shared/components/comments/comments-pane";
import {
  type CommentsPaneBranchScope,
  type CommentsPaneDraft,
  type CommentsPaneDrafts,
  CommentsPaneLoadStatus,
  NO_ANCHOR_STATE_LABELS,
} from "@repo/app/shared/components/comments/comments-pane-model";
import { mergeSessionsComments } from "@repo/app/shared/components/comments/sessions/comments-scope-merge";
import type { TraceCommentDraftTarget } from "@repo/app/shared/components/comments/sessions/comments-scope-model";
import { useAddressedCommentThread } from "@repo/app/shared/components/comments/sessions/use-addressed-comment-thread";
import { useSessionsCommentsPane } from "@repo/app/shared/components/comments/sessions/use-sessions-comments-pane";
import {
  CommentsPaneOpenKey,
  CommentsPaneWidthKey,
  DEFAULT_COMMENTS_WIDTH,
  useCommentsPaneVisibility,
  useCommentsPaneWidth,
  useEndCommentsPaneTransient,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { renderOrgMentionPaneComposer } from "@repo/app/users/components/org-mention-composer";
import type { RefObject } from "react";
import type { DocumentSessionsCommentsRead } from "./use-document-sessions-comments-read";

export type DocumentSessionsCommentsPaneProps = Readonly<{
  documentId: string;
  read: DocumentSessionsCommentsRead;
  coverageNote: string | null;
  composerTarget: TraceCommentDraftTarget | null;
  drafts: Readonly<{
    drafts: CommentsPaneDrafts;
    onDraftChange: (key: string, draft: CommentsPaneDraft | null) => void;
  }>;
  addressedThreadId: string | undefined;
  selectTabThenReveal: (tab: ArtifactDetailTab, reveal: () => void) => void;
  onRevealTraceAnchor: (anchor: TraceTextAnchor) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}>;

export function DocumentSessionsCommentsPane({
  addressedThreadId,
  composerTarget,
  coverageNote,
  documentId,
  drafts,
  onRevealTraceAnchor,
  read,
  returnFocusRef,
  selectTabThenReveal,
}: DocumentSessionsCommentsPaneProps) {
  const { hideTransiently, open, setOpen } = useCommentsPaneVisibility(
    CommentsPaneOpenKey.DocumentSessions
  );
  useEndCommentsPaneTransient(CommentsPaneOpenKey.DocumentSessions, documentId);
  const { commitWidth, setLiveWidth, width } = useCommentsPaneWidth(
    CommentsPaneWidthKey.DocumentSessions,
    DEFAULT_COMMENTS_WIDTH
  );
  const { sessionIds, sessionReports, timeline } = read;
  const { pane, retryLoad, selectThread, sessions } = useSessionsCommentsPane({
    composerTarget,
    hideTransiently,
    onRevealTraceAnchor,
    selectTabThenReveal,
    sessionIds,
    sessionReports,
    timeline,
  });
  const merged = mergeSessionsComments({
    sessionCount: sessionIds.length,
    sessions,
    timeline,
  });
  const branchScope: CommentsPaneBranchScope = {
    coverageNote,
    renderedSessionIds: sessionIds,
    selectedPullRequestKey: null,
    tab: "sessions",
  };
  useAddressedCommentThread({
    addressedThreadId,
    branchScope,
    loading: merged.status === CommentsPaneLoadStatus.Loading,
    onReveal: ALREADY_REVEALED,
    onSelect: selectThread,
    open,
    scoped: true,
    threads: merged.threads,
  });

  return (
    <CommentsPane
      anchorStateLabels={NO_ANCHOR_STATE_LABELS}
      branchScope={branchScope}
      commentLinkTab={ArtifactDetailTab.Sessions}
      drafts={drafts.drafts}
      identity={`${documentId}:sessions`}
      loadState={{ status: merged.status }}
      onDraftChange={drafts.onDraftChange}
      onOpenChange={setOpen}
      {...pane}
      onRetryLoad={retryLoad}
      onWidthChange={setLiveWidth}
      onWidthCommit={commitWidth}
      open={open}
      pendingDraftKeys={merged.pendingDraftKeys}
      renderComposer={renderOrgMentionPaneComposer}
      returnFocusRef={returnFocusRef}
      threads={merged.threads}
      width={width}
    />
  );
}
const ALREADY_REVEALED = () => undefined;
