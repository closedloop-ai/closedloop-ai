import assert from "node:assert/strict";
import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { test } from "vitest";
import { buildSessionTraceSyncFields } from "../src/main/database/session-trace.js";
import {
  baseSessionTraceInput as baseInput,
  traceTimelineRow as timelineRow,
  traceTokenEvent as tokenEvent,
} from "./session-trace-test-utils.js";

const bucketCost = (bucket: ActivityBucket): number =>
  bucket.cIn + bucket.cOut + bucket.cCache;

test("activity spreads across buckets when ended_at overshoots the last real activity", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T22:40:00.000Z",
      updatedAt: "2026-06-07T22:40:00.000Z",
      timelineRows: [
        timelineRow("2026-06-07T12:00:00.000Z"),
        timelineRow("2026-06-07T12:20:00.000Z"),
        timelineRow("2026-06-07T12:40:00.000Z"),
      ],
      tokenEvents: [
        tokenEvent("2026-06-07T12:00:00.000Z"),
        tokenEvent("2026-06-07T12:20:00.000Z"),
        tokenEvent("2026-06-07T12:40:00.000Z"),
      ],
    })
  );

  const buckets = fields.activityBuckets ?? [];
  assert.ok(buckets.length >= 3, "expected several buckets across the span");

  const costed = buckets.filter((bucket) => bucketCost(bucket) > 0);
  assert.ok(
    costed.length >= 2,
    `expected activity past the first bucket, got ${costed.length} costed of ${buckets.length}`
  );

  const lastBucket = buckets.at(-1);
  assert.ok(lastBucket, "expected a last bucket");
  assert.ok(
    bucketCost(lastBucket) > 0,
    "the last bucket must carry the trailing activity, not render idle"
  );
});

test("markers anchor past x=0 across a multi-hour activity span", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T20:00:00.000Z",
      updatedAt: "2026-06-07T20:00:00.000Z",
      timelineRows: [
        {
          eventType: "UserMessage",
          toolName: null,
          createdAt: "2026-06-07T12:00:00.000Z",
          label: "Prompt",
        },
        {
          eventType: "GitCommit",
          toolName: null,
          createdAt: "2026-06-07T14:00:00.000Z",
          label: "commit abc123",
        },
      ],
    })
  );

  const markers = fields.markers ?? [];
  const commit = markers.find((marker) => marker.kind === "commit");
  assert.ok(commit, "expected a commit marker");
  assert.ok(
    commit.x > 90,
    `commit marker should anchor near the end of its window, got x=${commit.x}`
  );
});

test("first-hour correctness is preserved for a session that actually ends on time", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:40:00.000Z",
      updatedAt: "2026-06-07T12:40:00.000Z",
      timelineRows: [
        timelineRow("2026-06-07T12:00:00.000Z"),
        timelineRow("2026-06-07T12:20:00.000Z"),
        timelineRow("2026-06-07T12:40:00.000Z"),
      ],
      tokenEvents: [
        tokenEvent("2026-06-07T12:00:00.000Z"),
        tokenEvent("2026-06-07T12:20:00.000Z"),
        tokenEvent("2026-06-07T12:40:00.000Z"),
      ],
    })
  );

  const buckets = fields.activityBuckets ?? [];
  const costed = buckets.filter((bucket) => bucketCost(bucket) > 0);
  assert.ok(
    costed.length >= 2,
    "an on-time session must still distribute activity across buckets"
  );
});
