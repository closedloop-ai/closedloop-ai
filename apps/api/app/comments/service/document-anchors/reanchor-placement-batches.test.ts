import { TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH } from "@repo/api/src/types/comment";
import { COMMENT_ANCHORS_MAX_BODY_BYTES } from "@repo/realtime-contract/comment-anchor-body-limit";
import {
  COMMENT_ANCHORS_PLACE_MAX,
  CommentAnchorPlaceMode,
  type PlaceCommentAnchorsRequest,
} from "@repo/realtime-contract/doc-sync-internal";
import { describe, expect, it } from "vitest";
import {
  type PlacementAnchor,
  placementRequests,
} from "./reanchor-placement-batches";

function anchor(index: number, exactLength = 1): PlacementAnchor {
  return {
    threadId: `thread-${String(index).padStart(3, "0")}`,
    quote: { exact: "x".repeat(exactLength), prefix: "", suffix: "" },
    position: { start: 0, end: exactLength },
  };
}

function bodyBytes(request: PlaceCommentAnchorsRequest): number {
  return Buffer.byteLength(JSON.stringify(request), "utf8");
}

function threadIds(requests: PlaceCommentAnchorsRequest[]): string[] {
  return requests.flatMap((request) =>
    request.anchors.map(({ threadId }) => threadId)
  );
}

describe("placementRequests (PLN-2187 T-4.1)", () => {
  it("splits by count when the anchors are small", () => {
    const anchors = Array.from(
      { length: COMMENT_ANCHORS_PLACE_MAX + 1 },
      (_, index) => anchor(index)
    );

    const requests = placementRequests(CommentAnchorPlaceMode.Full, anchors);

    expect(requests.map((request) => request.anchors.length)).toEqual([
      COMMENT_ANCHORS_PLACE_MAX,
      1,
    ]);
    expect(threadIds(requests)).toEqual(anchors.map((a) => a.threadId));
  });

  it("splits by body bytes under doc-sync's cap, keeping every anchor in order", () => {
    const anchors = Array.from(
      { length: COMMENT_ANCHORS_PLACE_MAX },
      (_, index) => anchor(index, 3000)
    );

    const requests = placementRequests(CommentAnchorPlaceMode.Missing, anchors);

    expect(requests.length).toBeGreaterThan(1);
    for (const request of requests) {
      expect(request.mode).toBe(CommentAnchorPlaceMode.Missing);
      expect(bodyBytes(request)).toBeLessThanOrEqual(
        COMMENT_ANCHORS_MAX_BODY_BYTES
      );
    }
    expect(threadIds(requests)).toEqual(anchors.map((a) => a.threadId));
  });

  it("fills a request up to exactly the byte cap", () => {
    const anchors = [anchor(0, 10), anchor(1, 10), anchor(2, 10)];
    const twoAnchorBytes = bodyBytes({
      mode: CommentAnchorPlaceMode.Full,
      anchors: anchors.slice(0, 2),
    });

    const requests = placementRequests(CommentAnchorPlaceMode.Full, anchors, {
      maxAnchors: COMMENT_ANCHORS_PLACE_MAX,
      maxBodyBytes: twoAnchorBytes,
    });

    expect(requests.map((request) => request.anchors.length)).toEqual([2, 1]);
    expect(bodyBytes(requests[0] as PlaceCommentAnchorsRequest)).toBe(
      twoAnchorBytes
    );
  });

  it("sends an anchor over the byte cap on its own, between its neighbours", () => {
    const anchors = [anchor(0), anchor(1, 500), anchor(2)];

    const requests = placementRequests(CommentAnchorPlaceMode.Full, anchors, {
      maxAnchors: COMMENT_ANCHORS_PLACE_MAX,
      maxBodyBytes: 200,
    });

    expect(requests.map((request) => threadIds([request]))).toEqual([
      ["thread-000"],
      ["thread-001"],
      ["thread-002"],
    ]);
  });

  it("keeps the largest valid stored anchor far under doc-sync's cap", () => {
    const longest = "\u0001".repeat(TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH);
    const request = {
      mode: CommentAnchorPlaceMode.Missing,
      anchors: [
        {
          threadId: "thread-000",
          quote: { exact: longest, prefix: longest, suffix: longest },
          position: { start: 0, end: TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH },
        },
      ],
    };

    expect(bodyBytes(request)).toBeLessThan(COMMENT_ANCHORS_MAX_BODY_BYTES / 2);
  });

  it("sends nothing for no anchors", () => {
    expect(placementRequests(CommentAnchorPlaceMode.Full, [])).toEqual([]);
  });
});
