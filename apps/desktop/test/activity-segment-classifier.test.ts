import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import { test } from "vitest";
import { COMPONENT_INVOCATION_STORED_REBUILD_REVISION } from "../src/main/collectors/engine/data-revision.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import {
  ACTIVITY_CLASSIFIER_VERSION,
  ACTIVITY_IDLE_GAP_MS,
  type ActivitySegmentRecord,
  activitySegmentId,
  classifyActivitySegments,
  deriveSessionBoundsMs,
  segmentIndexForMs,
} from "../src/main/collectors/parsing/activity-segment-classifier.js";
import { BUILTIN_TRANSCRIPT_SOURCES } from "../src/main/collectors/parsing/transcript-sources.js";
import {
  Harness,
  type NormalizedMessage,
  type NormalizedSession,
  type NormalizedTokenRecord,
} from "../src/main/collectors/types.js";
import { makeSession, toolUse } from "./normalized-session-test-utils.js";

const ms = (iso: string): number => Date.parse(iso);

function turn(timestamp: string): NormalizedTokenRecord {
  return {
    timestamp,
    model: "claude-sonnet-4-5",
    input: 100,
    output: 50,
    cacheRead: 10,
    cacheWrite: 5,
  };
}

function assertContiguousComplete(
  segments: ActivitySegmentRecord[],
  session: NormalizedSession
): void {
  const bounds = deriveSessionBoundsMs(session);
  if (!bounds) {
    throw new Error("expected derivable session bounds");
  }
  if (segments.length === 0) {
    throw new Error("expected at least one segment");
  }
  if (segments[0].startMs !== bounds.startMs) {
    throw new Error(
      `first segment must start at ${bounds.startMs}, got ${segments[0].startMs}`
    );
  }
  const last = segments.at(-1);
  if (!last || last.endMs !== bounds.endMs) {
    throw new Error(
      `last segment must end at ${bounds.endMs}, got ${last?.endMs}`
    );
  }
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].endMs <= segments[i].startMs) {
      throw new Error(`segment ${i} must have positive width`);
    }
    if (
      i + 1 < segments.length &&
      segments[i].endMs !== segments[i + 1].startMs
    ) {
      throw new Error(
        `segment ${i} must abut segment ${i + 1} (no gap / no overlap)`
      );
    }
  }
}

test("classify is deterministic: identical input → byte-identical records + IDs", () => {
  const session = makeSession({
    sessionId: "det",
    startedAt: "2026-06-01T00:00:00.000Z",
    endedAt: "2026-06-01T00:25:00.000Z",
    tokenSeries: [
      turn("2026-06-01T00:01:00.000Z"),
      turn("2026-06-01T00:20:00.000Z"),
    ],
  });

  const first = classifyActivitySegments(session, Harness.Claude);
  const second = classifyActivitySegments(session, Harness.Claude);
  assert.deepEqual(first, second, "two runs must produce deep-equal records");

  const idsA = first.map((s) => activitySegmentId("det", s.startMs, s.version));
  const idsB = second.map((s) =>
    activitySegmentId("det", s.startMs, s.version)
  );
  assert.deepEqual(idsA, idsB, "hashed IDs must be stable across runs");
  assert.equal(
    new Set(idsA).size,
    idsA.length,
    "segment IDs are unique within a session (start_ms is the natural key)"
  );
});

test("activitySegmentId matches sha256(sessionId|startMs|version)[:16]", () => {
  const expected = createHash("sha256")
    .update("sess|1717200000000|1")
    .digest("hex")
    .slice(0, 16);
  assert.equal(activitySegmentId("sess", 1_717_200_000_000, 1), expected);
  assert.notEqual(
    activitySegmentId("sess", 1, 1),
    activitySegmentId("sess", 2, 1),
    "different start_ms → different id"
  );
});

test("empty token series → a single `other` segment spanning [startMs, endMs)", () => {
  const session = makeSession({
    sessionId: "empty",
    startedAt: "2026-06-01T00:00:00.000Z",
    endedAt: "2026-06-01T00:05:00.000Z",
    tokenSeries: [],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].phase, ACTIVITY_PHASE.Other);
  assertContiguousComplete(segments, session);
});

test("turns within the idle threshold → one contiguous `other` segment", () => {
  const session = makeSession({
    sessionId: "active",
    startedAt: "2026-06-01T00:00:00.000Z",
    endedAt: "2026-06-01T00:05:00.000Z",
    tokenSeries: [
      turn("2026-06-01T00:01:00.000Z"),
      turn("2026-06-01T00:02:00.000Z"),
      turn("2026-06-01T00:03:00.000Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.equal(segments.length, 1, "no gap exceeds the threshold");
  assert.equal(segments[0].phase, ACTIVITY_PHASE.Other);
  assertContiguousComplete(segments, session);
  for (const t of session.tokenSeries) {
    assert.equal(segmentIndexForMs(segments, ms(t.timestamp)), 0);
  }
});

test("inter-turn gap ≥ threshold → first-class `idle` segment between two `other` neighbours", () => {
  const session = makeSession({
    sessionId: "idle",
    startedAt: "2026-06-01T00:00:00.000Z",
    endedAt: "2026-06-01T00:25:00.000Z",
    tokenSeries: [
      turn("2026-06-01T00:01:00.000Z"),
      turn("2026-06-01T00:20:00.000Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.deepEqual(
    segments.map((s) => s.phase),
    [ACTIVITY_PHASE.Other, ACTIVITY_PHASE.Idle, ACTIVITY_PHASE.Other],
    "idle is its own labelled kind, flanked by active segments"
  );
  assertContiguousComplete(segments, session);

  const idle = segments[1];
  assert.ok(
    idle.endMs - idle.startMs >= ACTIVITY_IDLE_GAP_MS,
    "idle span covers the inactivity gap"
  );
  const turnA = ms("2026-06-01T00:01:00.000Z");
  const turnB = ms("2026-06-01T00:20:00.000Z");
  assert.equal(segmentIndexForMs(segments, turnA), 0, "pre-gap turn is active");
  assert.equal(
    segmentIndexForMs(segments, turnB),
    2,
    "post-gap turn is active"
  );
  assert.ok(
    !(turnA >= idle.startMs && turnA < idle.endMs),
    "turn A is not inside the idle span"
  );
  assert.ok(
    !(turnB >= idle.startMs && turnB < idle.endMs),
    "turn B is not inside the idle span"
  );
});

test("segmentIndexForMs resolves the exclusive endMs to the last segment (inclusive arm)", () => {
  const session = makeSession({
    sessionId: "boundary",
    startedAt: "2026-06-01T00:00:00.000Z",
    endedAt: "2026-06-01T00:05:00.000Z",
    tokenSeries: [
      turn("2026-06-01T00:01:00.000Z"),
      turn("2026-06-01T00:05:00.000Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  const bounds = deriveSessionBoundsMs(session);
  assert.ok(bounds);
  assert.equal(segments.at(-1)?.endMs, bounds.endMs);
  assert.equal(
    segmentIndexForMs(segments, bounds.endMs),
    segments.length - 1,
    "probing at the exclusive endMs resolves to the last segment"
  );
  assert.equal(
    segmentIndexForMs(segments, bounds.startMs - 1),
    -1,
    "a timestamp before the first segment is unattributed"
  );
});

test("idle gap before a final turn at the session end → positive-width final segment (no zero-width row)", () => {
  const session = makeSession({
    sessionId: "tail-idle",
    startedAt: "2026-06-01T00:00:00.000Z",
    endedAt: "2026-06-01T00:20:00.000Z",
    tokenSeries: [
      turn("2026-06-01T00:00:00.000Z"),
      turn("2026-06-01T00:20:00.000Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.deepEqual(
    segments.map((s) => s.phase),
    [ACTIVITY_PHASE.Other, ACTIVITY_PHASE.Idle, ACTIVITY_PHASE.Other]
  );
  assertContiguousComplete(segments, session);
  const lastTurn = ms("2026-06-01T00:20:00.000Z");
  assert.equal(
    segmentIndexForMs(segments, lastTurn),
    2,
    "the final turn is attributed to the trailing active segment, not idle"
  );
});

test("AA-01: a late UNCATEGORIZED tool (null adapter category) anchors activity, not trailing idle", () => {
  const session = makeSession({
    sessionId: "late-uncategorized-tool",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:25:30.000Z",
    toolUses: [
      toolUse("Read", "2026-01-01T00:01:00.000Z"),
      toolUse("TodoWrite", "2026-01-01T00:25:00.000Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assertContiguousComplete(segments, session);
  const todoMs = ms("2026-01-01T00:25:00.000Z");
  const idx = segmentIndexForMs(segments, todoMs);
  assert.notEqual(idx, -1, "the late tool instant is attributed to a segment");
  assert.notEqual(
    segments[idx].phase,
    ACTIVITY_PHASE.Idle,
    "the uncategorized tool anchors ACTIVE time, not swallowed by trailing idle"
  );
  assert.ok(
    segments.some((s) => s.phase === ACTIVITY_PHASE.Idle),
    "the pre-tool inactivity is still an idle gap"
  );
});

test("deriveSessionBoundsMs encloses declared + observed timestamps; null when none parse", () => {
  const session = makeSession({
    sessionId: "bounds",
    startedAt: "2026-06-01T00:10:00.000Z",
    endedAt: "2026-06-01T00:12:00.000Z",
    tokenSeries: [
      turn("2026-06-01T00:00:00.000Z"),
      turn("2026-06-01T00:30:00.000Z"),
    ],
  });
  const bounds = deriveSessionBoundsMs(session);
  assert.deepEqual(bounds, {
    startMs: ms("2026-06-01T00:00:00.000Z"),
    endMs: ms("2026-06-01T00:30:00.000Z") + 1,
  });

  const undated = makeSession({
    sessionId: "undated",
    startedAt: null,
    endedAt: null,
    tokenSeries: [],
  });
  assert.equal(deriveSessionBoundsMs(undated), null);
  assert.deepEqual(classifyActivitySegments(undated, Harness.Claude), []);
});

test("real classifier: explore then implement never collapse into one label (AC-002)", () => {
  const session = makeSession({
    sessionId: "plan-build",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:05:00.000Z",
    toolUses: [
      toolUse("Read", "2026-01-01T00:01:00.000Z"),
      toolUse("Grep", "2026-01-01T00:01:30.000Z"),
      toolUse("Read", "2026-01-01T00:02:00.000Z"),
      toolUse("Edit", "2026-01-01T00:03:00.000Z"),
      toolUse("Write", "2026-01-01T00:03:30.000Z"),
      toolUse("Edit", "2026-01-01T00:04:00.000Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.deepEqual(
    segments.map((s) => s.phase),
    [ACTIVITY_PHASE.Explore, ACTIVITY_PHASE.Implement],
    "read-heavy region and mutate region stay distinct adjacent windows"
  );
  assertContiguousComplete(segments, session);
  assert.deepEqual(classifyActivitySegments(session, Harness.Claude), segments);
});

test("pure-planning session: no fabricated implement; declared provenance recorded (AC-002.3, FR-7)", () => {
  const session = makeSession({
    sessionId: "pure-plan",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:05:00.000Z",
    slashCommands: [{ name: "plan", timestamp: "2026-01-01T00:00:30.000Z" }],
    messages: [
      { role: "human", timestamp: "2026-01-01T00:01:00.000Z", text: null },
      { role: "human", timestamp: "2026-01-01T00:02:00.000Z", text: null },
      { role: "human", timestamp: "2026-01-01T00:03:00.000Z", text: null },
    ],
    toolUses: [toolUse("Read", "2026-01-01T00:01:30.000Z")],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.ok(
    segments.every((s) => s.phase !== ACTIVITY_PHASE.Implement),
    "no implement window is fabricated without any code mutation"
  );
  assert.ok(
    segments.some((s) => s.evidenceLayers.includes("declared")),
    "the declared plan signal surfaces as declared provenance"
  );
  assertContiguousComplete(segments, session);
});

test("no assumed plan-first order: a session may START in implement (FR-10)", () => {
  const session = makeSession({
    sessionId: "debug-first",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:05:00.000Z",
    toolUses: [
      toolUse("Edit", "2026-01-01T00:01:00.000Z"),
      toolUse("Edit", "2026-01-01T00:01:30.000Z"),
      toolUse("Read", "2026-01-01T00:03:00.000Z"),
      toolUse("Grep", "2026-01-01T00:03:30.000Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.deepEqual(
    segments.map((s) => s.phase),
    [ACTIVITY_PHASE.Implement, ACTIVITY_PHASE.Implement],
    "opens in implement; trailing reads inherit it as a carried window"
  );
  assert.deepEqual(segments.at(-1)?.evidenceLayers, []);
  assertContiguousComplete(segments, session);
});

test("hysteresis: a lone off-pattern turn inside a burst does not open a new window", () => {
  const session = makeSession({
    sessionId: "hysteresis",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:05:00.000Z",
    toolUses: [
      toolUse("Edit", "2026-01-01T00:01:00.000Z"),
      toolUse("Edit", "2026-01-01T00:01:30.000Z"),
      toolUse("Read", "2026-01-01T00:02:00.000Z"),
      toolUse("Edit", "2026-01-01T00:02:30.000Z"),
      toolUse("Edit", "2026-01-01T00:03:00.000Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.deepEqual(
    segments.map((s) => s.phase),
    [ACTIVITY_PHASE.Implement],
    "the transient Read is absorbed, not split into its own window"
  );
  assertContiguousComplete(segments, session);
});

test("ambiguous window (read + mutate tie) lands in explicit `other` below the floor (AC-005)", () => {
  const session = makeSession({
    sessionId: "ambiguous",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:05:00.000Z",
    toolUses: [
      toolUse("Read", "2026-01-01T00:02:00.000Z"),
      toolUse("Edit", "2026-01-01T00:02:00.000Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].phase, ACTIVITY_PHASE.Other);
  assert.ok(
    segments[0].confidence < 0.5,
    "other carries its sub-floor confidence, never force-fit"
  );
  assertContiguousComplete(segments, session);
});

test("FEA-4184: a bare-human → declared-plan transition is not absorbed by hysteresis (no retro-relabel)", () => {
  const session = makeSession({
    sessionId: "bare-human-then-plan",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:05:00.000Z",
    messages: [
      { role: "human", timestamp: "2026-01-01T00:01:00.000Z", text: null },
    ],
    slashCommands: [
      { name: "create-plan", timestamp: "2026-01-01T00:01:30.000Z" },
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assertContiguousComplete(segments, session);

  assert.notEqual(
    segments[0].phase,
    ACTIVITY_PHASE.Plan,
    "the bare-human region before the declaration is never relabelled plan"
  );
  const planSeg = segments.find((s) => s.phase === ACTIVITY_PHASE.Plan);
  assert.ok(planSeg, "the declared plan still produces a plan segment");
  assert.ok(
    planSeg.startMs >= ms("2026-01-01T00:01:30.000Z"),
    "plan begins at the declaration, not at the earlier bare-human turn"
  );
});

test("FEA-4184: a bare human turn with NO plan declaration never yields a plan segment", () => {
  const session = makeSession({
    sessionId: "bare-human-only",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:05:00.000Z",
    messages: [
      { role: "human", timestamp: "2026-01-01T00:01:00.000Z", text: null },
      { role: "human", timestamp: "2026-01-01T00:02:00.000Z", text: null },
    ],
    toolUses: [
      toolUse("mcp__closedloop__get-document", "2026-01-01T00:02:30.000Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.ok(
    segments.every((s) => s.phase !== ACTIVITY_PHASE.Plan),
    "no plan segment without a plan-specific declaration"
  );
  assertContiguousComplete(segments, session);
});

test("a compaction marker does not split or relabel a window", () => {
  const base = {
    sessionId: "compaction",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:05:00.000Z",
    toolUses: [
      toolUse("Edit", "2026-01-01T00:01:00.000Z"),
      toolUse("Edit", "2026-01-01T00:02:00.000Z"),
      toolUse("Edit", "2026-01-01T00:03:00.000Z"),
    ],
  };
  const withoutCompaction = classifyActivitySegments(
    makeSession(base),
    Harness.Claude
  );
  const withCompaction = classifyActivitySegments(
    makeSession({
      ...base,
      compactions: [{ timestamp: "2026-01-01T00:02:30.000Z" }],
    }),
    Harness.Claude
  );
  assert.deepEqual(
    withCompaction,
    withoutCompaction,
    "compactions are not evidence — the tiling is identical with or without one"
  );
  assert.deepEqual(
    withoutCompaction.map((s) => s.phase),
    [ACTIVITY_PHASE.Implement]
  );
});

function humanMsg(timestamp: string): NormalizedMessage {
  return { role: "human", timestamp, text: "…" };
}

test("AA-01: a zero-assistant-turn session detects idle from human-message instants", () => {
  const session = makeSession({
    sessionId: "human-only-idle",
    startedAt: "2026-06-26T14:11:57.859Z",
    endedAt: "2026-06-26T14:34:00.382Z",
    tokenSeries: [],
    userMessages: 2,
    messages: [
      humanMsg("2026-06-26T14:11:57.859Z"),
      humanMsg("2026-06-26T14:34:00.382Z"),
    ],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  const idle = segments.filter((s) => s.phase === ACTIVITY_PHASE.Idle);
  assert.equal(
    idle.length,
    1,
    "the 22-minute dead gap is now a single idle span"
  );
  assert.ok(
    idle[0].endMs - idle[0].startMs >= ACTIVITY_IDLE_GAP_MS,
    "idle span clears the gap threshold"
  );
  assertContiguousComplete(segments, session);
});

for (const harness of [Harness.Claude, Harness.Codex]) {
  test(`AA-01: dead time AFTER the last activity instant tiles as trailing idle (${harness})`, () => {
    const session = makeSession({
      sessionId: `tail-idle-${harness}`,
      startedAt: "2026-06-17T00:53:00.000Z",
      endedAt: "2026-06-17T01:53:00.000Z",
      tokenSeries: [turn("2026-06-17T00:54:00.000Z")],
    });
    const segments = classifyActivitySegments(session, harness);
    assert.equal(
      segments.at(-1)?.phase,
      ACTIVITY_PHASE.Idle,
      "the final segment is idle, not a multi-minute active tail"
    );
    assertContiguousComplete(segments, session);
  });
}

test("AA-01: dead time BEFORE the first activity instant tiles as leading idle", () => {
  const session = makeSession({
    sessionId: "head-idle",
    startedAt: "2026-06-17T00:00:00.000Z",
    endedAt: "2026-06-17T01:00:30.000Z",
    tokenSeries: [turn("2026-06-17T01:00:00.000Z")],
  });
  const segments = classifyActivitySegments(session, Harness.Claude);
  assert.equal(
    segments[0].phase,
    ACTIVITY_PHASE.Idle,
    "the leading hour of dead time is idle, not active"
  );
  assertContiguousComplete(segments, session);
});

test("FEA-4184: the classifier re-tiles Copilot/OpenCode sessions at the current version", () => {
  for (const harness of [Harness.Copilot, Harness.OpenCode]) {
    const session = makeSession({
      sessionId: `retile-${harness}`,
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: "2026-01-01T00:05:00.000Z",
      toolUses: [
        toolUse("patch", "2026-01-01T00:01:00.000Z"),
        toolUse("patch", "2026-01-01T00:02:00.000Z"),
      ],
    });
    const segments = classifyActivitySegments(session, harness);
    assertContiguousComplete(segments, session);
    assert.ok(
      segments.every((s) => s.version === ACTIVITY_CLASSIFIER_VERSION),
      `${harness} segments carry the current classifier version`
    );
  }
});

test("FEA-4184: Copilot/OpenCode are absent from the segment-backfill source list (the gap the effectiveDataRevision() bump covers)", () => {
  const backfillHarnesses = new Set(
    BUILTIN_TRANSCRIPT_SOURCES.map((s) => s.harness)
  );
  assert.ok(
    !backfillHarnesses.has(Harness.Copilot),
    "Copilot is not a BUILTIN_TRANSCRIPT_SOURCE — it can't be re-tiled by the classifier backfill"
  );
  assert.ok(
    !backfillHarnesses.has(Harness.OpenCode),
    "OpenCode is not a BUILTIN_TRANSCRIPT_SOURCE — it can't be re-tiled by the classifier backfill"
  );
  assert.ok(
    effectiveDataRevision() > COMPONENT_INVOCATION_STORED_REBUILD_REVISION,
    "effectiveDataRevision() advanced so the collector rebuild reprocesses Copilot/OpenCode to the new classifier version"
  );
});
