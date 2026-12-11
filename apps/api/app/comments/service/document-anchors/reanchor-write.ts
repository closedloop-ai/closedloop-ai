import {
  CommentAnchorState,
  type CommentAnchorText,
  parseStoredCommentAnchor,
  StoredCommentAnchorReadStatus,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import { type TransactionClient, withDb } from "@repo/database";
import {
  CommentAnchorPlacementState,
  type PlaceCommentAnchorsResponse,
} from "@repo/realtime-contract/doc-sync-internal";
import {
  CommentDataInvalidReason,
  reportCommentDataInvalid,
} from "@/app/comments/comment-data-invalid";
import { lockDocSyncRequestClaimTx } from "@/app/doc-sync/outbox/request-queue";
import {
  COMMENT_OUTBOUND_SYNC_PROVIDERS,
  commitThreadChanges,
} from "../comment-command-pipeline";
import { CommentArtifactType } from "../comment-target";
import { type ThreadChange, ThreadChangeKind } from "../comment-thread-signal";
import { commentAnchorToStoredJson } from "../trace-comment-anchor-json";
import type { ReanchorClaim } from "./reanchor-queue";

type PlacementResult = PlaceCommentAnchorsResponse["results"][number];

export type AnchoredDocument = { organizationId: string; artifactId: string };

export async function writePlacements(
  claim: ReanchorClaim,
  threadIds: readonly string[],
  results: PlaceCommentAnchorsResponse["results"]
): Promise<boolean> {
  return await withDb.tx(async (tx) => {
    if (!(await lockDocSyncRequestClaimTx(tx, claim))) {
      return false;
    }
    await writeAnchorPlacementsTx(tx, claim, threadIds, results);
    return true;
  });
}

export async function writeAnchorPlacementsTx(
  tx: TransactionClient,
  document: AnchoredDocument,
  threadIds: readonly string[],
  results: PlaceCommentAnchorsResponse["results"]
): Promise<void> {
  const written = await storeAnchorPlacementsTx(
    tx,
    document,
    threadIds,
    results
  );
  await signalUpdatedThreadsTx(
    tx,
    document,
    written.map(({ threadId }) => threadId)
  );
}

export async function writeAnchorSnapshotTx(
  tx: TransactionClient,
  document: AnchoredDocument,
  threadIds: readonly string[],
  results: PlaceCommentAnchorsResponse["results"]
): Promise<void> {
  const written = await storeAnchorPlacementsTx(
    tx,
    document,
    threadIds,
    results
  );
  const selectorOnly = written
    .filter(({ stateChanged }) => !stateChanged)
    .map(({ threadId }) => threadId);
  if (selectorOnly.length > 0) {
    await tx.commentThread.updateMany({
      where: {
        id: { in: selectorOnly },
        organizationId: document.organizationId,
        artifactId: document.artifactId,
      },
      data: { revision: { increment: 1 } },
    });
  }
  await signalUpdatedThreadsTx(
    tx,
    document,
    written
      .filter(({ stateChanged }) => stateChanged)
      .map(({ threadId }) => threadId)
  );
}

async function signalUpdatedThreadsTx(
  tx: TransactionClient,
  document: AnchoredDocument,
  threadIds: readonly string[]
): Promise<void> {
  await commitThreadChanges(tx, {
    target: {
      organizationId: document.organizationId,
      artifactId: document.artifactId,
      artifactType: CommentArtifactType.Document,
    },
    outboundSyncProvider:
      COMMENT_OUTBOUND_SYNC_PROVIDERS[CommentPolicyKey.NativeDocument],
    changes: threadIds.map(
      (threadId): ThreadChange => ({
        threadId,
        kind: ThreadChangeKind.Updated,
      })
    ),
  });
}

async function storeAnchorPlacementsTx(
  tx: TransactionClient,
  document: AnchoredDocument,
  threadIds: readonly string[],
  results: PlaceCommentAnchorsResponse["results"]
): Promise<WrittenPlacement[]> {
  const rows = await tx.commentThread.findMany({
    where: {
      id: { in: [...threadIds] },
      organizationId: document.organizationId,
      artifactId: document.artifactId,
    },
    select: { id: true, anchor: true, anchorState: true },
  });
  const stored = new Map(rows.map((row) => [row.id, row]));
  const written: WrittenPlacement[] = [];
  for (const result of results) {
    const row = stored.get(result.threadId);
    const read = row ? parseStoredCommentAnchor(row.anchor) : undefined;
    if (
      !row ||
      read?.status !== StoredCommentAnchorReadStatus.Valid ||
      read.anchor.kind !== CommentAnchorKind.Text
    ) {
      continue;
    }
    const anchor = storableAnchor(document, read.anchor, result);
    const anchorState = ANCHOR_STATE_BY_PLACEMENT[result.state];
    const stateChanged = row.anchorState !== anchorState;
    if (!stateChanged && isSameSelector(read.anchor, anchor)) {
      continue;
    }
    const updated = await tx.commentThread.updateMany({
      where: {
        id: row.id,
        organizationId: document.organizationId,
        artifactId: document.artifactId,
      },
      data: { anchorState, anchor: commentAnchorToStoredJson(anchor) },
    });
    if (updated.count > 0) {
      written.push({ threadId: row.id, stateChanged });
    }
  }
  return written;
}

function storableAnchor(
  document: AnchoredDocument,
  anchor: CommentAnchorText,
  result: PlacementResult
): CommentAnchorText {
  const placed = placedAnchor(anchor, result);
  const read = parseStoredCommentAnchor(commentAnchorToStoredJson(placed));
  if (read.status === StoredCommentAnchorReadStatus.Valid) {
    return placed;
  }
  reportCommentDataInvalid({
    reason: CommentDataInvalidReason.PlacedAnchorInvalid,
    organizationId: document.organizationId,
    threadId: result.threadId,
  });
  return anchor;
}

function placedAnchor(
  anchor: CommentAnchorText,
  result: PlacementResult
): CommentAnchorText {
  if (
    result.state === CommentAnchorPlacementState.Orphaned ||
    result.quote === undefined
  ) {
    return anchor;
  }
  const { position: _stored, ...rest } = anchor;
  const position = result.position ?? anchor.position;
  return {
    ...rest,
    quote: result.quote,
    ...(position ? { position } : {}),
  };
}

function isSameSelector(a: CommentAnchorText, b: CommentAnchorText): boolean {
  return (
    a.quote.exact === b.quote.exact &&
    a.quote.prefix === b.quote.prefix &&
    a.quote.suffix === b.quote.suffix &&
    a.position?.start === b.position?.start &&
    a.position?.end === b.position?.end
  );
}

const ANCHOR_STATE_BY_PLACEMENT = {
  [CommentAnchorPlacementState.Anchored]: CommentAnchorState.Anchored,
  [CommentAnchorPlacementState.Moved]: CommentAnchorState.Moved,
  [CommentAnchorPlacementState.Orphaned]: CommentAnchorState.Orphaned,
} as const satisfies Record<CommentAnchorPlacementState, CommentAnchorState>;

type WrittenPlacement = { threadId: string; stateChanged: boolean };
