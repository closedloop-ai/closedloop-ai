import assert from "node:assert/strict";
import { test } from "vitest";
import { buildSessionTraceSyncFields } from "../src/main/database/session-trace.js";
import {
  baseSessionTraceInput as baseInput,
  traceTimelineRow as timelineRow,
} from "./session-trace-test-utils.js";

const idleLabelToken = /idle/i;

test("FEA-4275: waitingUser is a clean idle duration with no baked-in 'idle' label", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      timelineRows: [
        timelineRow("2026-06-07T12:02:00.000Z", "AssistantMessage"),
        timelineRow("2026-06-07T12:07:00.000Z", "UserMessage"),
      ],
    })
  );

  assert.equal(fields.waitingUser, "5m");
  assert.equal(idleLabelToken.test(fields.waitingUser ?? ""), false);
});

test("FEA-4275: active + idle stay within wall (excluded gaps are the remainder)", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:08:00.000Z",
      timelineRows: [
        timelineRow("2026-06-07T12:01:00.000Z", "AssistantMessage"),
        timelineRow("2026-06-07T12:03:00.000Z", "AssistantMessage"),
        timelineRow("2026-06-07T12:08:00.000Z", "UserMessage"),
      ],
    })
  );

  assert.equal(fields.wallClock, "8m");
  assert.equal(fields.activeAgent, "2m");
  assert.equal(fields.waitingUser, "5m");
});

test("ISS-4569: a measured zero emits '0s', not the unknown null", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:00:00.000Z",
      timelineRows: [timelineRow("2026-06-07T12:00:00.000Z", "UserMessage")],
    })
  );

  assert.equal(fields.wallClock, "0s");
  assert.equal(fields.activeAgent, "0s");
  assert.equal(fields.waitingUser, "0s");
});

test("ISS-4569: a session that only ever worked reports a measured-zero waitingUser beside a nonzero activeAgent", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:03:00.000Z",
      timelineRows: [
        timelineRow("2026-06-07T12:01:00.000Z", "AssistantMessage"),
        timelineRow("2026-06-07T12:03:00.000Z", "AssistantMessage"),
      ],
    })
  );

  assert.equal(fields.activeAgent, "2m");
  assert.equal(fields.waitingUser, "0s");
});

test("ISS-4569: no timeline rows leaves the components unmeasured (null), not a fabricated zero", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      timelineRows: [],
    })
  );

  assert.equal(fields.activeAgent, null);
  assert.equal(fields.waitingUser, null);
});

test("ISS-4569: a trace whose rows all carry unparseable timestamps is unmeasured, not a measured zero", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      timelineRows: [
        timelineRow("not-a-timestamp", "AssistantMessage"),
        timelineRow("", "UserMessage"),
      ],
    })
  );

  assert.equal(fields.activeAgent, null);
  assert.equal(fields.waitingUser, null);
});

test("ISS-4569: a mixed trace still measures over the rows that do parse", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:08:00.000Z",
      timelineRows: [
        timelineRow("2026-06-07T12:01:00.000Z", "AssistantMessage"),
        timelineRow("2026-06-07T12:03:00.000Z", "AssistantMessage"),
        timelineRow("garbage", "AssistantMessage"),
        timelineRow("2026-06-07T12:08:00.000Z", "UserMessage"),
      ],
    })
  );

  assert.equal(fields.activeAgent, "2m");
  assert.equal(fields.waitingUser, "5m");
});

test("ISS-4569: measured-zero and unmeasured components both emit a PRESENT key, so a reimport still clears a stale nonzero value", () => {
  const measuredZero = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:00:00.000Z",
      timelineRows: [timelineRow("2026-06-07T12:00:00.000Z", "UserMessage")],
    })
  );
  assert.ok("activeAgent" in measuredZero);
  assert.ok("waitingUser" in measuredZero);

  const unmeasured = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      timelineRows: [],
    })
  );
  assert.ok("activeAgent" in unmeasured);
  assert.ok("waitingUser" in unmeasured);
});
