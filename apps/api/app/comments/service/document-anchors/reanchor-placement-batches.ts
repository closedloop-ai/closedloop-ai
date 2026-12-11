import { COMMENT_ANCHORS_MAX_BODY_BYTES } from "@repo/realtime-contract/comment-anchor-body-limit";
import {
  COMMENT_ANCHORS_PLACE_MAX,
  type CommentAnchorPlaceMode,
  type PlaceCommentAnchorsRequest,
} from "@repo/realtime-contract/doc-sync-internal";

export type PlacementAnchor = PlaceCommentAnchorsRequest["anchors"][number];

export type PlacementBatchLimits = {
  maxAnchors: number;
  maxBodyBytes: number;
};

export function placementRequests(
  mode: CommentAnchorPlaceMode,
  anchors: readonly PlacementAnchor[],
  limits: PlacementBatchLimits = PLACEMENT_BATCH_LIMITS
): PlaceCommentAnchorsRequest[] {
  const envelopeBytes = jsonBytes({ mode, anchors: [] });
  const requests: PlaceCommentAnchorsRequest[] = [];
  let batch: PlacementAnchor[] = [];
  let bodyBytes = envelopeBytes;
  for (const anchor of anchors) {
    const entryBytes = jsonBytes(anchor) + (batch.length > 0 ? 1 : 0);
    const full =
      batch.length >= limits.maxAnchors ||
      bodyBytes + entryBytes > limits.maxBodyBytes;
    if (batch.length > 0 && full) {
      requests.push({ mode, anchors: batch });
      batch = [anchor];
      bodyBytes = envelopeBytes + jsonBytes(anchor);
      continue;
    }
    batch.push(anchor);
    bodyBytes += entryBytes;
  }
  if (batch.length > 0) {
    requests.push({ mode, anchors: batch });
  }
  return requests;
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

const PLACEMENT_BATCH_LIMITS: PlacementBatchLimits = {
  maxAnchors: COMMENT_ANCHORS_PLACE_MAX,
  maxBodyBytes: COMMENT_ANCHORS_MAX_BODY_BYTES,
};
