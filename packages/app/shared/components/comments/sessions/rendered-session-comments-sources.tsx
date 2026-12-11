"use client";

import type { CollectionCapabilities } from "@repo/api/src/types/comment-capabilities";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import type { CommentsDataSource } from "@repo/app/shared/comments/comments-data-source";
import type { ArtifactCommentWrites } from "@repo/app/shared/comments/use-artifact-comment-writes";
import { useArtifactComments } from "@repo/app/shared/comments/use-artifact-comments";
import type { AttachmentPreviewUrl } from "@repo/app/shared/comments/use-comment-attachment-previews";
import { CommentsPaneLoadStatus } from "@repo/app/shared/components/comments/comments-pane-model";
import {
  RealtimeProvider,
  useRealtimeClient,
} from "@repo/app/shared/realtime/realtime-provider";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  budgetedRealtimePort,
  queuedCommentReads,
} from "./comments-fanout-budget";
import {
  COMMENTS_READ_CONCURRENCY,
  SESSION_COMMENTS_CHANNEL_BUDGET,
} from "./comments-scope-model";

export type SessionComments = {
  capabilities: CollectionCapabilities | null;
  threads: readonly CommentThreadDto[];
  status: CommentsPaneLoadStatus;
  pendingDraftKeys: readonly string[];
  retry: () => void;
  writes: ArtifactCommentWrites;
  attachmentPreviewUrl: AttachmentPreviewUrl;
};

export type SessionCommentsReports = ReadonlyMap<string, SessionComments>;

export type ReportSessionComments = (
  sessionId: string,
  comments: SessionComments | null
) => void;

export function useSessionCommentsReports(): [
  SessionCommentsReports,
  ReportSessionComments,
] {
  const [reports, setReports] = useState<SessionCommentsReports>(
    () => new Map()
  );
  const report = useCallback<ReportSessionComments>(
    (sessionId, comments) =>
      setReports((current) => {
        if (
          comments === null
            ? !current.has(sessionId)
            : current.get(sessionId) === comments
        ) {
          return current;
        }
        const next = new Map(current);
        if (comments === null) {
          next.delete(sessionId);
        } else {
          next.set(sessionId, comments);
        }
        return next;
      }),
    []
  );
  return [reports, report];
}

export function SessionCommentsSources({
  dataSource,
  onReport,
  organizationId,
  reports,
  sessionIds,
}: {
  dataSource: CommentsDataSource;
  onReport: ReportSessionComments;
  organizationId: string | null | undefined;
  reports: SessionCommentsReports;
  sessionIds: readonly string[];
}) {
  const reads = useMemo(
    () => queuedCommentReads(dataSource, COMMENTS_READ_CONCURRENCY),
    [dataSource]
  );
  const client = useRealtimeClient();
  const channels = useMemo(
    () =>
      client && budgetedRealtimePort(client, SESSION_COMMENTS_CHANNEL_BUDGET),
    [client]
  );
  const enabled = sessionReadsEnabled(sessionIds, reports);
  return (
    <RealtimeProvider client={channels}>
      {sessionIds.map((sessionId) => (
        <SessionCommentsSource
          dataSource={reads}
          enabled={enabled.has(sessionId)}
          key={sessionId}
          onReport={onReport}
          organizationId={organizationId}
          sessionId={sessionId}
        />
      ))}
    </RealtimeProvider>
  );
}

function SessionCommentsSource({
  dataSource,
  enabled,
  onReport,
  organizationId,
  sessionId,
}: {
  dataSource: CommentsDataSource;
  enabled: boolean;
  onReport: ReportSessionComments;
  organizationId: string | null | undefined;
  sessionId: string;
}) {
  const comments = useArtifactComments(
    { id: sessionId },
    { dataSource, organizationId, enabled }
  );
  const latestRetry = useRef(comments.onRetryLoad);
  useEffect(() => {
    latestRetry.current = comments.onRetryLoad;
  });
  const retry = useCallback(() => latestRetry.current(), []);
  const {
    attachmentPreviewUrl,
    capabilities,
    onCreateThread,
    onDelete,
    onEdit,
    onReopen,
    onReply,
    onResolve,
    onRetrySync,
    pendingDraftKeys,
    threads,
  } = comments;
  const status = comments.loadState.status;
  useEffect(() => {
    onReport(sessionId, {
      attachmentPreviewUrl,
      capabilities: capabilities ?? null,
      pendingDraftKeys,
      retry,
      status,
      threads,
      writes: {
        onCreateThread,
        onDelete,
        onEdit,
        onReopen,
        onReply,
        onResolve,
        onRetrySync,
      },
    });
  }, [
    attachmentPreviewUrl,
    capabilities,
    onCreateThread,
    onDelete,
    onEdit,
    onReopen,
    onReply,
    onReport,
    onResolve,
    onRetrySync,
    pendingDraftKeys,
    retry,
    sessionId,
    status,
    threads,
  ]);
  useEffect(() => () => onReport(sessionId, null), [onReport, sessionId]);
  return null;
}

function sessionReadsEnabled(
  sessionIds: readonly string[],
  reports: SessionCommentsReports
): ReadonlySet<string> {
  const enabled = new Set<string>();
  let inFlight = 0;
  for (const sessionId of sessionIds) {
    const status = reports.get(sessionId)?.status;
    if (
      status === CommentsPaneLoadStatus.Ready ||
      status === CommentsPaneLoadStatus.Error
    ) {
      enabled.add(sessionId);
    } else if (inFlight < COMMENTS_READ_CONCURRENCY) {
      enabled.add(sessionId);
      inFlight += 1;
    }
  }
  return enabled;
}
