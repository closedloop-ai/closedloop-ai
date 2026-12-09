import { CommentReanchorMode, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  COMMENT_ANCHORS_PLACE_MAX,
  CommentAnchorPlacementState,
  type PlaceCommentAnchorsResponse,
  type ReadCommentAnchorsResponse,
} from "@repo/realtime-contract/doc-sync-internal";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { waitUntil } from "@vercel/functions";
import {
  type DocSyncCallResult,
  docSyncInternalClient,
} from "@/app/doc-sync/internal/internal-client";
import { mayHaveReachedDocSync } from "@/app/doc-sync/internal/unsent-call";
import { isUuid } from "@/lib/is-uuid";
import { drainReanchorForArtifact } from "./reanchor-drain";
import { enqueueReanchorTx } from "./reanchor-queue";
import { type AnchoredDocument, writeAnchorSnapshotTx } from "./reanchor-write";

export async function snapshotCommentAnchors(
  document: SeededDocument
): Promise<void> {
  try {
    const read = await docSyncInternalClient().readCommentAnchors(
      generateDocumentRoomId(document.organizationId, document.slug),
      { timeoutMs: ANCHOR_SNAPSHOT_READ_TIMEOUT_MS }
    );
    if (!read.ok) {
      if (read.failure !== InternalCallFailure.NotConfigured) {
        reportSnapshotFailed(document, read.code ?? read.failure);
      }
      return;
    }
    for (const batch of liveMarkBatches(read.value.marks)) {
      await withDb.tx((tx) =>
        writeAnchorSnapshotTx(
          tx,
          document,
          batch.map(({ threadId }) => threadId),
          batch
        )
      );
    }
  } catch (error) {
    reportSnapshotFailed(
      document,
      error instanceof Error ? error.name : typeof error
    );
  }
}

export function scheduleFullReanchorAfterSeed(
  document: AnchoredDocument,
  seed: DocSyncCallResult<{ applied: boolean }>
): void {
  if (seed.ok) {
    if (seed.value.applied) {
      waitUntil(enqueueAndDrainFullReanchor(document));
    }
    return;
  }
  if (mayHaveReachedDocSync(seed)) {
    const notBefore = new Date(Date.now() + FIRST_OPEN_REANCHOR_DELAY_MS);
    waitUntil(enqueueFullReanchor(document, notBefore));
  }
}

export async function enqueueFullReanchor(
  document: AnchoredDocument,
  notBefore?: Date
): Promise<FullReanchorEnqueue> {
  try {
    await withDb.tx((tx) =>
      enqueueReanchorTx(tx, {
        organizationId: document.organizationId,
        artifactId: document.artifactId,
        mode: CommentReanchorMode.FULL,
        notBefore,
      })
    );
    return FullReanchorEnqueue.Recorded;
  } catch (error) {
    log.error("Comment re-anchor enqueue failed", {
      event: REANCHOR_ENQUEUE_FAILED_EVENT,
      organizationId: document.organizationId,
      artifactId: document.artifactId,
      code: error instanceof Error ? error.name : typeof error,
    });
    return FullReanchorEnqueue.Failed;
  }
}

async function enqueueAndDrainFullReanchor(
  document: AnchoredDocument
): Promise<void> {
  if ((await enqueueFullReanchor(document)) === FullReanchorEnqueue.Recorded) {
    await drainReanchorForArtifact(document.artifactId);
  }
}

function liveMarkBatches(
  marks: ReadCommentAnchorsResponse["marks"]
): PlaceCommentAnchorsResponse["results"][] {
  const firstLive = new Map<
    string,
    PlaceCommentAnchorsResponse["results"][number]
  >();
  for (const { threadId, orphan, quote, position } of marks) {
    if (orphan || firstLive.has(threadId) || !isUuid(threadId)) {
      continue;
    }
    firstLive.set(threadId, {
      threadId,
      state: CommentAnchorPlacementState.Anchored,
      quote,
      position,
    });
  }
  const results = [...firstLive.values()];
  const batches: PlaceCommentAnchorsResponse["results"][] = [];
  for (
    let start = 0;
    start < results.length;
    start += COMMENT_ANCHORS_PLACE_MAX
  ) {
    batches.push(results.slice(start, start + COMMENT_ANCHORS_PLACE_MAX));
  }
  return batches;
}

function reportSnapshotFailed(document: SeededDocument, code: string): void {
  log.warn("Comment anchor snapshot failed", {
    event: ANCHOR_SNAPSHOT_FAILED_EVENT,
    organizationId: document.organizationId,
    artifactId: document.artifactId,
    code,
  });
}

export type SeededDocument = AnchoredDocument & { slug: string };

export const FullReanchorEnqueue = {
  Recorded: "recorded",
  Failed: "failed",
} as const;
export type FullReanchorEnqueue =
  (typeof FullReanchorEnqueue)[keyof typeof FullReanchorEnqueue];

export const ANCHOR_SNAPSHOT_FAILED_EVENT = "comments.anchor_snapshot_failed";
export const REANCHOR_ENQUEUE_FAILED_EVENT = "comments.reanchor_enqueue_failed";

export const ANCHOR_SNAPSHOT_READ_TIMEOUT_MS = 3000;

export const FIRST_OPEN_REANCHOR_DELAY_MS = 10_000;
