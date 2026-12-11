"use client";

import { CommentSurface } from "@repo/api/src/types/comment";
import {
  type ArtifactComments,
  useArtifactComments,
  useHttpCommentsDataSource,
} from "@repo/app/shared/comments/use-artifact-comments";
import {
  type SessionCommentsReports,
  SessionCommentsSources,
  useSessionCommentsReports,
} from "@repo/app/shared/components/comments/sessions/rendered-session-comments-sources";
import {
  CommentsPaneOpenKey,
  useCommentsPaneVisibility,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";
import { type ReactNode, useState } from "react";

export type DocumentSessionsCommentsRead = Readonly<{
  timeline: ArtifactComments;
  sessionReports: SessionCommentsReports;
  sessionIds: readonly string[];
}>;

export function useDocumentSessionsCommentsRead({
  active,
  documentId,
  renderedSessionIds,
}: Readonly<{
  active: boolean;
  documentId: string;
  renderedSessionIds: readonly string[];
}>): { read: DocumentSessionsCommentsRead; sources: ReactNode } {
  const dataSource = useHttpCommentsDataSource();
  const organizationId = useCurrentUser().data?.organizationId;
  const { open } = useCommentsPaneVisibility(
    CommentsPaneOpenKey.DocumentSessions
  );
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  if (active && open && openedOn !== documentId) {
    setOpenedOn(documentId);
  }
  const enabled = active && (open || openedOn === documentId);
  const timeline = useArtifactComments(
    { id: documentId, surface: CommentSurface.DocumentTimeline },
    { dataSource, organizationId, enabled }
  );
  const [sessionReports, reportSession] = useSessionCommentsReports();
  const sessionIds = enabled ? renderedSessionIds : NO_SESSION_IDS;
  return {
    read: { sessionIds, sessionReports, timeline },
    sources: (
      <SessionCommentsSources
        dataSource={dataSource}
        onReport={reportSession}
        organizationId={organizationId}
        reports={sessionReports}
        sessionIds={sessionIds}
      />
    ),
  };
}

const NO_SESSION_IDS: readonly string[] = [];
