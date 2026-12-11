"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { useCommentMentionBody } from "@repo/app/documents/components/feed-sidebar/sources/unified-comment-body";
import { useUnifiedCommentSourceContext } from "@repo/app/documents/components/feed-sidebar/sources/unified-comment-source-provider";
import { CommentsPane } from "@repo/app/shared/components/comments/comments-pane";
import {
  COMMENTS_NARROW_QUERY,
  isAnchorRevealable,
  NO_ANCHOR_STATE_LABELS,
} from "@repo/app/shared/components/comments/comments-pane-model";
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
import { useReactorName } from "@repo/app/users/hooks/use-reactor-name";
import { useMediaQuery } from "@repo/design-system/hooks/use-media-query";
import type { RefObject } from "react";

export function DocumentArtifactCommentsPane({
  currentVersion,
  document,
  returnFocusRef,
}: Readonly<{
  currentVersion: number;
  document: Pick<DocumentDetail, "id" | "latestVersion">;
  returnFocusRef?: RefObject<HTMLElement | null>;
}>) {
  const context = useUnifiedCommentSourceContext();
  const { hideTransiently, open, setOpen } = useCommentsPaneVisibility(
    CommentsPaneOpenKey.DocumentArtifact
  );
  useEndCommentsPaneTransient(
    CommentsPaneOpenKey.DocumentArtifact,
    document.id
  );
  const { commitWidth, setLiveWidth, width } = useCommentsPaneWidth(
    CommentsPaneWidthKey.DocumentArtifact,
    DEFAULT_COMMENTS_WIDTH
  );
  const narrow = useMediaQuery(COMMENTS_NARROW_QUERY);
  const renderBody = useCommentMentionBody();
  const reactorName = useReactorName();
  const { callbacks } = context;
  const onCreateThread =
    currentVersion === document.latestVersion
      ? callbacks.onCreateThread
      : undefined;
  return (
    <CommentsPane
      anchorStateLabels={NO_ANCHOR_STATE_LABELS}
      capabilities={context.capabilities}
      commentLinkTab={ArtifactDetailTab.Artifact}
      composerTarget={context.composerTarget}
      drafts={context.drafts}
      focusKey={context.composerFocusKey}
      identity={document.id}
      loadState={context.loadState}
      {...callbacks}
      onCancelTarget={context.cancelTextTarget ?? undefined}
      onCreateThread={onCreateThread}
      onOpenChange={setOpen}
      onRevealAnchor={(thread) => {
        callbacks.onRevealAnchor?.(thread);
        if (
          narrow &&
          isAnchorRevealable(thread, context.revealableAnchorKinds)
        ) {
          hideTransiently();
        }
      }}
      onWidthChange={setLiveWidth}
      onWidthCommit={commitWidth}
      open={open}
      pendingDraftKeys={context.pendingDraftKeys}
      reactorName={reactorName}
      renderBody={renderBody}
      renderComposer={renderOrgMentionPaneComposer}
      returnFocusRef={returnFocusRef}
      revealableAnchorKinds={context.revealableAnchorKinds}
      scrollRequest={context.editorSelection}
      selectedThreadId={context.selectedThreadId}
      threads={context.threads}
      width={width}
    />
  );
}
