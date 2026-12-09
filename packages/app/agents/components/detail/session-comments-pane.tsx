"use client";

import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import {
  createArtifactAnchorAdapter,
  createCommentAnchorRegistry,
  createTraceAnchorAdapter,
} from "@repo/app/shared/comments/comment-anchor-adapters";
import type { CommentsDataSource } from "@repo/app/shared/comments/comments-data-source";
import {
  NO_COLLECTION_CAPABILITIES,
  useArtifactComments,
  useHttpCommentsDataSource,
} from "@repo/app/shared/comments/use-artifact-comments";
import { CommentsPane } from "@repo/app/shared/components/comments/comments-pane";
import {
  anchorPreviewText,
  COMMENTS_NARROW_QUERY,
  NO_ANCHOR_STATE_LABELS,
} from "@repo/app/shared/components/comments/comments-pane-model";
import { useCommentsPaneDrafts } from "@repo/app/shared/components/comments/use-comments-pane-drafts";
import {
  CommentsPaneOpenKey,
  CommentsPaneWidthKey,
  useCommentsPaneVisibility,
  useCommentsPaneWidth,
  useEndCommentsPaneTransient,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { renderOrgMentionPaneComposer } from "@repo/app/users/components/org-mention-composer";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";
import { useMediaQuery } from "@repo/design-system/hooks/use-media-query";
import type { RefObject } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_COMMENTS_RAIL_WIDTH } from "./session-detail-workspace";

export type SessionCommentsPaneProps = {
  sessionId: string;
  visible: boolean;
  selectTabThenReveal: (
    tab: typeof ArtifactDetailTab.Sessions,
    reveal: () => void
  ) => void;
  traceJump: RefObject<((row: number) => void) | null>;
  traceSelection: TraceTextAnchor | null;
  onRevealedAnchorChange: (anchor: TraceTextAnchor | null) => void;
  onTraceSelectionUsed: () => void;
  addressedThreadId?: string | null;
};

export function SessionCommentsPane(props: SessionCommentsPaneProps) {
  const dataSource = useHttpCommentsDataSource();
  const organizationId = useCurrentUser().data?.organizationId;
  return (
    <SessionCommentsPaneContent
      {...props}
      dataSource={dataSource}
      organizationId={organizationId}
    />
  );
}

export function SessionCommentsPaneContent({
  addressedThreadId,
  dataSource,
  onRevealedAnchorChange,
  onTraceSelectionUsed,
  organizationId,
  selectTabThenReveal,
  sessionId,
  traceJump,
  traceSelection,
  visible,
}: SessionCommentsPaneProps & {
  dataSource: CommentsDataSource;
  organizationId: string | null | undefined;
}) {
  const comments = useArtifactComments(
    { id: sessionId },
    { dataSource, organizationId }
  );
  const { drafts, onDraftChange } = useCommentsPaneDrafts(sessionId);
  const { commitWidth, setLiveWidth, width } = useCommentsPaneWidth(
    CommentsPaneWidthKey.Session,
    DEFAULT_COMMENTS_RAIL_WIDTH
  );
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const narrow = useMediaQuery(COMMENTS_NARROW_QUERY);
  const currentTraceSelection = useRef(traceSelection);
  useEffect(() => {
    currentTraceSelection.current = traceSelection;
  }, [traceSelection]);
  const { hideTransiently, open, setOpen, showTransiently } =
    useCommentsPaneVisibility(CommentsPaneOpenKey.Session);
  useEndCommentsPaneTransient(CommentsPaneOpenKey.Session, sessionId);
  useEffect(() => {
    if (traceSelection !== null) {
      showTransiently();
    }
  }, [showTransiently, traceSelection]);
  useEffect(() => {
    if (addressedThreadId) {
      showTransiently();
    }
  }, [addressedThreadId, showTransiently]);
  const addressedIsListed =
    addressedThreadId !== null &&
    addressedThreadId !== undefined &&
    comments.threads.some((thread) => thread.id === addressedThreadId);
  useEffect(() => {
    if (addressedThreadId && addressedIsListed) {
      setSelectedThreadId(addressedThreadId);
    }
  }, [addressedThreadId, addressedIsListed]);
  const registry = useMemo(
    () =>
      createCommentAnchorRegistry([
        createArtifactAnchorAdapter(),
        createTraceAnchorAdapter({
          captureSelection: () => traceSelection,
          jumpToRow: (row) =>
            selectTabThenReveal(ArtifactDetailTab.Sessions, () =>
              traceJump.current?.(row)
            ),
        }),
      ]),
    [selectTabThenReveal, traceJump, traceSelection]
  );
  const composerAnchor = registry.capture(CommentAnchorKind.Trace);

  if (!(visible && open)) {
    return null;
  }
  const reveal = (thread: CommentThreadDto) => {
    setSelectedThreadId(thread.id);
    if (!registry.reveal(thread)) {
      return;
    }
    onRevealedAnchorChange(traceAnchorOf(thread));
    if (narrow) {
      hideTransiently();
    }
  };
  const onCreateThread: typeof comments.onCreateThread = async (input) => {
    const posted = traceSelection;
    await comments.onCreateThread(input);
    if (
      input.anchor.kind === CommentAnchorKind.Trace &&
      currentTraceSelection.current === posted
    ) {
      onTraceSelectionUsed();
    }
  };
  return (
    <CommentsPane
      anchorStateLabels={NO_ANCHOR_STATE_LABELS}
      attachmentPreviewUrl={comments.attachmentPreviewUrl}
      capabilities={comments.capabilities ?? NO_COLLECTION_CAPABILITIES}
      commentLinkTab={ArtifactDetailTab.Sessions}
      composerTarget={
        composerAnchor
          ? {
              anchor: composerAnchor,
              label: anchorPreviewText(composerAnchor) ?? undefined,
            }
          : null
      }
      drafts={drafts}
      identity={sessionId}
      loadState={comments.loadState}
      onCreateThread={onCreateThread}
      onDelete={comments.onDelete}
      onDraftChange={onDraftChange}
      onEdit={comments.onEdit}
      onOpenChange={setOpen}
      onReopen={comments.onReopen}
      onReply={comments.onReply}
      onResolve={comments.onResolve}
      onRetryLoad={comments.onRetryLoad}
      onRetrySync={comments.onRetrySync}
      onRevealAnchor={reveal}
      onSelectThread={setSelectedThreadId}
      onWidthChange={setLiveWidth}
      onWidthCommit={commitWidth}
      open
      pendingDraftKeys={comments.pendingDraftKeys}
      renderComposer={renderOrgMentionPaneComposer}
      revealableAnchorKinds={registry.revealableAnchorKinds}
      selectedThreadId={selectedThreadId}
      threads={comments.threads}
      width={width}
    />
  );
}

function traceAnchorOf(thread: CommentThreadDto): TraceTextAnchor | null {
  if (thread.anchor?.kind !== CommentAnchorKind.Trace) {
    return null;
  }
  const { kind: _kind, ...anchor } = thread.anchor;
  return anchor;
}
