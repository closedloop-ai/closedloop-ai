import assert from "node:assert/strict";
import { test } from "vitest";
import { buildSessionTraceSyncFields } from "../src/main/database/session-trace.js";
import {
  baseSessionTraceInput as baseInput,
  traceTimelineRow as timelineRow,
  traceTokenEvent as tokenEvent,
} from "./session-trace-test-utils.js";

test("open session anchors wall-clock to last activity, not the drifted updated_at", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: null,
      updatedAt: "2026-06-27T12:00:00.000Z",
      timelineRows: [
        timelineRow("2026-06-07T12:05:00.000Z"),
        timelineRow("2026-06-07T12:18:00.000Z"),
      ],
    })
  );
  assert.equal(fields.wallClock, "18m");
});

test("open session uses the token-event extent when it is the latest activity", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: null,
      updatedAt: "2026-06-27T12:00:00.000Z",
      timelineRows: [timelineRow("2026-06-07T12:05:00.000Z")],
      tokenEvents: [tokenEvent("2026-06-07T12:25:00.000Z")],
    })
  );
  assert.equal(fields.wallClock, "25m");
});

test("ended session bounds wallClock by ended_at, ignoring later activity", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:30:00.000Z",
      updatedAt: "2026-06-27T12:00:00.000Z",
      timelineRows: [timelineRow("2026-06-07T12:45:00.000Z")],
    })
  );
  assert.equal(fields.wallClock, "30m");
});

test("ISS-5131: six days of post-terminal activity drift cannot inflate wallClock", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-07-28T14:58:31.028Z",
      endedAt: "2026-07-29T22:02:53.365Z",
      updatedAt: "2026-08-04T17:58:39.726Z",
      timelineRows: [
        timelineRow("2026-07-29T20:00:00.000Z"),
        timelineRow("2026-08-04T17:28:37.425Z"),
      ],
    })
  );
  assert.equal(fields.wallClock, "31h 4m");
});

test("open session with no activity falls back to updated_at", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: null,
      updatedAt: "2026-06-07T12:07:00.000Z",
      timelineRows: [],
      tokenEvents: [],
    })
  );
  assert.equal(fields.wallClock, "7m");
});

test("ISS-4447: ended session ignores the post-session updated_at re-sync bump", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-07-24T19:20:36.000Z",
      endedAt: "2026-07-27T19:13:21.000Z",
      updatedAt: "2026-07-27T20:22:15.000Z",
      timelineRows: [timelineRow("2026-07-27T19:13:00.000Z")],
      tokenEvents: [tokenEvent("2026-07-27T19:13:20.000Z")],
    })
  );
  assert.equal(fields.wallClock, "71h 52m");
});
