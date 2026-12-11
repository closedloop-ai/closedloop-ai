"use client";

import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import type { CollectionCapabilities } from "@repo/api/src/types/comment-capabilities";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import {
  createArtifactAnchorAdapter,
  createCodeAnchorAdapter,
  createCommentAnchorRegistry,
  createTraceAnchorAdapter,
} from "@repo/app/shared/comments/comment-anchor-adapters";
import {
  type ArtifactComments,
  NO_COLLECTION_CAPABILITIES,
} from "@repo/app/shared/comments/use-artifact-comments";
import { COMMENTS_NARROW_QUERY } from "@repo/app/shared/components/comments/comments-pane-model";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { useMediaQuery } from "@repo/design-system/hooks/use-media-query";
import { useMemo, useState } from "react";
import {
  mergeAttachmentPreviewUrl,
  routeSessionsCommentWrites,
} from "./comments-scope-merge";
import type { TraceCommentDraftTarget } from "./comments-scope-model";
import type {
  SessionComments,
  SessionCommentsReports,
} from "./rendered-session-comments-sources";

export function useSessionsCommentsPane({
  composerTarget,
  hideTransiently,
  onRevealTraceAnchor,
  selectTabThenReveal,
  sessionIds,
  sessionReports,
  timeline,
}: Readonly<{
  composerTarget: TraceCommentDraftTarget | null;
  hideTransiently: () => void;
  onRevealTraceAnchor: (anchor: TraceTextAnchor) => void;
  selectTabThenReveal: (
    tab: typeof ArtifactDetailTab.Sessions,
    reveal: () => void
  ) => void;
  sessionIds: readonly string[];
  sessionReports: SessionCommentsReports;
  timeline: ArtifactComments;
}>) {
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const narrow = useMediaQuery(COMMENTS_NARROW_QUERY);
  const composerTrace = composerTarget?.anchor.trace ?? null;
  const registry = useMemo(
    () =>
      createCommentAnchorRegistry([
        createArtifactAnchorAdapter(),
        createCodeAnchorAdapter(),
        createTraceAnchorAdapter({
          captureSelection: () => composerTrace,
          jumpToRow: (_row, anchor) =>
            selectTabThenReveal(ArtifactDetailTab.Sessions, () =>
              onRevealTraceAnchor(anchor)
            ),
        }),
      ]),
    [composerTrace, onRevealTraceAnchor, selectTabThenReveal]
  );
  const sessions = sessionIds.flatMap((sessionId) => {
    const comments = sessionReports.get(sessionId);
    return comments ? [comments] : [];
  });
  const capabilities = timeline.capabilities ?? NO_COLLECTION_CAPABILITIES;
  const composerAnchor = registry.capture(CommentAnchorKind.Trace);
  return {
    pane: {
      ...routeSessionsCommentWrites({
        composerTarget,
        sessionReports,
        sessions,
        timeline,
      }),
      attachmentPreviewUrl: mergeAttachmentPreviewUrl(timeline, sessions),
      capabilities,
      composerTarget:
        composerAnchor && composerTarget
          ? { anchor: composerAnchor, label: composerTarget.anchor.label }
          : null,
      onRevealAnchor: (thread: CommentThreadDto) => {
        setSelectedThreadId(thread.id);
        if (registry.reveal(thread) && narrow) {
          hideTransiently();
        }
      },
      onSelectThread: setSelectedThreadId,
      revealableAnchorKinds: registry.revealableAnchorKinds,
      selectedThreadId,
      threadCapabilities: (thread: CommentThreadDto): CollectionCapabilities =>
        sessionOwning(sessions, thread)?.capabilities ?? capabilities,
    },
    retryLoad: () => {
      timeline.onRetryLoad();
      for (const session of sessions) {
        session.retry();
      }
    },
    selectThread: setSelectedThreadId,
    sessions,
  };
}

function sessionOwning(
  sessions: readonly SessionComments[],
  thread: CommentThreadDto
): SessionComments | undefined {
  return sessions.find((comments) =>
    comments.threads.some(({ id }) => id === thread.id)
  );
}
