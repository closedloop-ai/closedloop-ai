import {
  type CommentAnchorText,
  parseStoredCommentAnchor,
  StoredCommentAnchorReadStatus,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import {
  CommentReanchorMode,
  DocSyncRequestKind,
  withDb,
} from "@repo/database";
import { log } from "@repo/observability/log";
import { CommentAnchorPlaceMode } from "@repo/realtime-contract/doc-sync-internal";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { waitUntil } from "@vercel/functions";
import { docSyncInternalClient } from "@/app/doc-sync/internal/internal-client";
import {
  DocSyncDrainOutcome,
  settledAs,
} from "@/app/doc-sync/outbox/drain-outcome";
import {
  claimDueDocSyncRequests,
  DocSyncRequestSettlement,
  rescheduleDocSyncRequest,
  settleDocSyncRequest,
} from "@/app/doc-sync/outbox/request-queue";
import { removeClosedThreadMarks } from "./reanchor-closed-marks";
import { placementRequests } from "./reanchor-placement-batches";
import { REANCHOR_MAX_ATTEMPTS, type ReanchorClaim } from "./reanchor-queue";
import { writePlacements } from "./reanchor-write";

export function scheduleReanchorDrain(artifactId: string): void {
  waitUntil(drainReanchorForArtifact(artifactId));
}

export async function drainReanchorForArtifact(
  artifactId: string
): Promise<DocSyncDrainOutcome | null> {
  try {
    const [claim] = await claimDueDocSyncRequests(1, {
      kinds: [DocSyncRequestKind.COMMENT_MARKS],
      artifactId,
    });
    return claim ? await drainClaimedReanchor(claim) : null;
  } catch (error) {
    reportDrainThrew({ artifactId }, error);
    return null;
  }
}

export async function drainClaimedReanchor(
  claim: ReanchorClaim
): Promise<DocSyncDrainOutcome> {
  let errorCode: string | null;
  try {
    errorCode = await placeClaimedReanchor(claim);
  } catch (error) {
    reportDrainThrew(claim, error);
    errorCode = REANCHOR_THREW_ERROR_CODE;
  }
  if (errorCode === null) {
    return settledAs(
      await settleDocSyncRequest(claim),
      DocSyncDrainOutcome.Drained
    );
  }
  if (claim.attempts < REANCHOR_MAX_ATTEMPTS) {
    return settledAs(
      await rescheduleDocSyncRequest(claim, errorCode),
      DocSyncDrainOutcome.Rescheduled
    );
  }
  const abandoned = await settleDocSyncRequest(claim);
  if (abandoned === DocSyncRequestSettlement.Settled) {
    log.warn("Comment re-anchor request abandoned", {
      event: REANCHOR_ABANDONED_EVENT,
      organizationId: claim.organizationId,
      artifactId: claim.artifactId,
      mode: claim.mode,
      attempts: claim.attempts,
      lastErrorCode: errorCode,
    });
  }
  return settledAs(abandoned, DocSyncDrainOutcome.Abandoned);
}

async function placeClaimedReanchor(
  claim: ReanchorClaim
): Promise<string | null> {
  if (claim.removeClosedMarks) {
    const removeFailure = await removeClosedThreadMarks(claim);
    if (removeFailure !== null) {
      return removeFailure;
    }
  }
  const loaded = await loadReanchorTargets(claim);
  if (!loaded) {
    return null;
  }
  const client = docSyncInternalClient();
  const room = generateDocumentRoomId(claim.organizationId, loaded.slug);
  const mode =
    claim.mode === CommentReanchorMode.FULL
      ? CommentAnchorPlaceMode.Full
      : CommentAnchorPlaceMode.Missing;
  const anchors = loaded.threads.map(({ id, anchor }) => ({
    threadId: id,
    quote: anchor.quote,
    ...(anchor.position ? { position: anchor.position } : {}),
  }));
  for (const request of placementRequests(mode, anchors)) {
    const placed = await client.placeCommentAnchors(room, request);
    if (!placed.ok) {
      return placed.code ?? placed.failure;
    }
    const threadIds = request.anchors.map(({ threadId }) => threadId);
    if (!(await writePlacements(claim, threadIds, placed.value.results))) {
      return null;
    }
  }
  return null;
}

type ReanchorThread = {
  id: string;
  anchor: CommentAnchorText;
};

async function loadReanchorTargets(
  claim: ReanchorClaim
): Promise<{ slug: string; threads: ReanchorThread[] } | null> {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: { id: claim.artifactId, organizationId: claim.organizationId },
      select: {
        slug: true,
        commentThreads: {
          where: {
            organizationId: claim.organizationId,
            anchor: { path: ["kind"], equals: CommentAnchorKind.Text },
            comments: { some: { deletedAt: null } },
            ...(claim.mode === CommentReanchorMode.MISSING
              ? { anchorState: null }
              : {}),
          },
          select: { id: true, anchor: true },
          orderBy: { id: "asc" },
        },
      },
    })
  );
  if (!artifact?.slug) {
    return null;
  }
  const threads: ReanchorThread[] = [];
  for (const row of artifact.commentThreads) {
    const read = parseStoredCommentAnchor(row.anchor);
    if (
      read.status === StoredCommentAnchorReadStatus.Valid &&
      read.anchor.kind === CommentAnchorKind.Text
    ) {
      threads.push({ id: row.id, anchor: read.anchor });
    }
  }
  return threads.length > 0 ? { slug: artifact.slug, threads } : null;
}

function reportDrainThrew(
  context: { artifactId: string; organizationId?: string },
  error: unknown
): void {
  log.error("Comment re-anchor drain threw", {
    event: REANCHOR_DRAIN_FAILED_EVENT,
    ...context,
    error,
  });
}

export const REANCHOR_THREW_ERROR_CODE = "threw";
export const REANCHOR_ABANDONED_EVENT = "comments.reanchor_abandoned";
export const REANCHOR_DRAIN_FAILED_EVENT = "comments.reanchor_drain_failed";
