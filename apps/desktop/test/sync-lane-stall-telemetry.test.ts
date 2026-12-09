import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { Observability } from "../src/main/telemetry/observability.js";
import { reportSyncLaneStall } from "../src/main/telemetry/sync-lane-stall-telemetry.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";
import {
  SYNC_LANE_IDS,
  SyncLaneDeadLetteredBasis,
  SyncLaneStallKind,
} from "../src/shared/sync-burndown-contract.js";

const STALL_CATEGORY = "sync.durable_cursor.stalled";
const NO_PROGRESS_RE = /is running with 2928 item\(s\) still owed/;
const NO_PROGRESS_ZERO_RE = /completed 0 unit\(s\)/;
const UNKNOWN_ITEMS_RE = /with unknown item\(s\) still owed/;
const LOWER_BOUND_ITEMS_RE = /with >=200 item\(s\) still owed/;
const EXACT_ITEMS_RE = /with 200 item\(s\) still owed/;
const CURSOR_FROZEN_RE = /durable cursor that did not advance/;
const GATE_SHUT_RE =
  /is NOT RUNNING while this machine is consented to deliver/;
const GATE_SHUT_ITEMS_RE = /with 3031 item\(s\) still owed/;
const RESUME_READ_FAILED_RE =
  /is RUNNING but cannot read its persisted resume state/;
const RESUME_READ_MIGRATION_RE =
  /check this machine for an unapplied desktop migration/;
const RESUME_READ_ZERO_DISOWNED_RE =
  /measured remainder of 0 item\(s\) is not evidence that it is caught up/;
const NEVER_PERSISTED_RE = /never persisted/;
const STALE_AGE_RE = /5s stale/;
const STATUS_COUNT_RE =
  /15 dead-lettered right now \(live queue status count, not a cumulative loss total\)/;
const FALLEN_STATUS_COUNT_RE =
  /7 dead-lettered right now \(live queue status count, not a cumulative loss total\)/;
const LEDGER_RE =
  /4 dead-lettered right now \(durable abandoned-id ledger, not a cumulative loss total\)/;
const NO_DEAD_LETTER_STATE_RE = /no dead-letter state on this lane/;
const UNKNOWN_BASIS_RE =
  /9 dead-lettered right now \(basis unknown, not a cumulative loss total\)/;
const BARE_DEAD_LETTERED_RE = /\d+ dead-lettered\)/;
const GATE_SHUT_LEDGER_RE =
  /4 dead-lettered right now \(durable abandoned-id ledger, not a cumulative loss total\)/;
const UNMEASURED_BASIS_RE = /dead-lettered not measured this sample/;

function captureStall(
  input: Parameters<typeof reportSyncLaneStall>[0],
  desktopClientVersion?: string
): EnrichedTelemetryEvent[] {
  const events: EnrichedTelemetryEvent[] = [];
  Observability.init({
    telemetrySend: (event) => events.push(event),
    ...(desktopClientVersion === undefined ? {} : { desktopClientVersion }),
  });
  try {
    reportSyncLaneStall(input);
  } finally {
    Observability.reset();
  }
  return events;
}

describe("reportSyncLaneStall (ISS-5973)", () => {
  const baseInput = {
    lane: "session_metadata",
    workCompletedSincePrevious: 0,
    durableCursorAgeMs: 5000,
    deadLetteredCount: 0,
  };

  it("describes a no-progress stall by the backlog it is not draining", () => {
    const events = captureStall({
      ...baseInput,
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: 2928,
    });

    assert.equal(events.length, 1);
    assert.equal(events[0]?.category, STALL_CATEGORY);
    assert.equal(events[0]?.severity, "error");
    assert.match(String(events[0]?.message), NO_PROGRESS_RE);
    assert.match(String(events[0]?.message), NO_PROGRESS_ZERO_RE);
  });

  it("reports an unmeasurable backlog as unknown, never a fabricated zero", () => {
    const events = captureStall({
      ...baseInput,
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: null,
    });

    assert.match(String(events[0]?.message), UNKNOWN_ITEMS_RE);
  });

  it("marks a capped backlog as a FLOOR rather than an exact count", () => {
    const events = captureStall({
      ...baseInput,
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: 200,
      itemsRemainingIsLowerBound: true,
    });

    assert.equal(events.length, 1);
    assert.match(String(events[0]?.message), LOWER_BOUND_ITEMS_RE);
  });

  it("prints an exact count bare when the probe did not cap", () => {
    const events = captureStall({
      ...baseInput,
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: 200,
    });

    assert.match(String(events[0]?.message), EXACT_ITEMS_RE);
    assert.doesNotMatch(String(events[0]?.message), LOWER_BOUND_ITEMS_RE);
  });

  it("keeps the cursor-frozen wording for a cursor-frozen stall", () => {
    const events = captureStall({
      ...baseInput,
      workCompletedSincePrevious: 50,
      kind: SyncLaneStallKind.CursorFrozen,
    });

    assert.match(String(events[0]?.message), CURSOR_FROZEN_RE);
    assert.match(String(events[0]?.message), STALE_AGE_RE);
  });

  it("ISS-8768: describes a GATE-SHUT stall as not running, not as a frozen cursor", () => {
    const events = captureStall({
      ...baseInput,
      kind: SyncLaneStallKind.GateShutWithBacklog,
      itemsRemaining: 3031,
    });

    assert.equal(events.length, 1);
    assert.equal(events[0]?.category, STALL_CATEGORY);
    assert.match(String(events[0]?.message), GATE_SHUT_RE);
    assert.match(String(events[0]?.message), GATE_SHUT_ITEMS_RE);
    assert.doesNotMatch(
      String(events[0]?.message),
      CURSOR_FROZEN_RE,
      "a gated lane must never borrow the cursor-frozen wording"
    );
  });

  it("ISS-9823: describes a failing RESUME READ by the read, and disowns the zero remainder", () => {
    const events = captureStall({
      ...baseInput,
      kind: SyncLaneStallKind.ResumeReadFailed,
      itemsRemaining: 0,
    });

    assert.equal(events.length, 1);
    assert.equal(events[0]?.category, STALL_CATEGORY);
    assert.match(String(events[0]?.message), RESUME_READ_FAILED_RE);
    assert.match(
      String(events[0]?.message),
      RESUME_READ_ZERO_DISOWNED_RE,
      "the 0 must be stated and disowned in the same breath, or the alert reads as the opposite of the condition"
    );
    assert.match(
      String(events[0]?.message),
      RESUME_READ_MIGRATION_RE,
      "the operator action here is a durable read, not a queue or a credential"
    );
    assert.doesNotMatch(String(events[0]?.message), CURSOR_FROZEN_RE);
    assert.doesNotMatch(String(events[0]?.message), GATE_SHUT_RE);
  });

  it("still emits when kind is ABSENT, as a pre-ISS-5973 caller sends", () => {
    const events = captureStall({
      ...baseInput,
      workCompletedSincePrevious: 7,
    });

    assert.equal(events.length, 1, "an older caller must not lose its alert");
    assert.equal(events[0]?.category, STALL_CATEGORY);
    assert.match(String(events[0]?.message), CURSOR_FROZEN_RE);
  });

  it("still emits on an UNRECOGNISED kind from a newer build", () => {
    const events = captureStall({
      ...baseInput,
      workCompletedSincePrevious: 7,
      kind: "a_kind_this_build_has_never_heard_of",
    });

    assert.equal(
      events.length,
      1,
      "an unknown kind must degrade to the generic wording, not drop the alert"
    );
    assert.match(String(events[0]?.message), CURSOR_FROZEN_RE);
  });

  it("names a cursor that was never persisted rather than inventing an age", () => {
    const events = captureStall({
      ...baseInput,
      workCompletedSincePrevious: 7,
      durableCursorAgeMs: null,
    });

    assert.match(String(events[0]?.message), NEVER_PERSISTED_RE);
  });

  it("ISS-7401: carries lane and kind as GROUPABLE fields, not only inside prose", () => {
    const events = captureStall({
      ...baseInput,
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: 2928,
      itemsRemainingIsLowerBound: true,
      deadLetteredCount: 62,
    });

    assert.deepEqual(events[0]?.diagnostics?.syncLaneStall, {
      lane: "session_metadata",
      kind: SyncLaneStallKind.NoProgress,
      workCompletedSincePrevious: 0,
      deadLetteredCount: 62,
      durableCursorAgeMs: 5000,
      itemsRemaining: 2928,
      itemsRemainingIsLowerBound: true,
    });
  });

  it("ISS-7401: carries a reported cleared-row count of ZERO, and omits an unmeasured one", () => {
    const cleared = captureStall({
      ...baseInput,
      queueRowsClearedSincePrevious: 0,
    });
    assert.equal(
      cleared[0]?.diagnostics?.syncLaneStall?.queueRowsClearedSincePrevious,
      0
    );

    const unmeasured = captureStall({
      ...baseInput,
      queueRowsClearedSincePrevious: null,
    });
    assert.equal(
      Object.hasOwn(
        unmeasured[0]?.diagnostics?.syncLaneStall ?? {},
        "queueRowsClearedSincePrevious"
      ),
      false,
      "a lane that keeps no counter must not report having cleared nothing"
    );
  });

  it("ISS-7401: omits an unmeasurable backlog and a never-written cursor rather than zeroing them", () => {
    const events = captureStall({
      ...baseInput,
      durableCursorAgeMs: null,
      itemsRemaining: null,
      workCompletedSincePrevious: 7,
    });

    const diagnostics = events[0]?.diagnostics?.syncLaneStall;
    assert.equal(Object.hasOwn(diagnostics ?? {}, "durableCursorAgeMs"), false);
    assert.equal(Object.hasOwn(diagnostics ?? {}, "itemsRemaining"), false);
    assert.equal(diagnostics?.kind, SyncLaneStallKind.CursorFrozen);
  });

  it("ISS-8589: keeps the BREAKDOWN for a lane outside the closed set, coarsening only the lane", () => {
    const events = captureStall({
      ...baseInput,
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: 2928,
      deadLetteredCount: 62,
      lane: "a_lane_from_the_future",
    });

    assert.equal(events.length, 1);
    assert.equal(events[0]?.category, STALL_CATEGORY);
    assert.deepEqual(events[0]?.diagnostics?.syncLaneStall, {
      lane: "unknown",
      kind: "no_progress",
      workCompletedSincePrevious: 0,
      deadLetteredCount: 62,
      durableCursorAgeMs: 5000,
      itemsRemaining: 2928,
      itemsRemainingIsLowerBound: false,
    });
  });

  it("ISS-8589: emits the breakdown on EVERY lane in the closed set", () => {
    for (const lane of SYNC_LANE_IDS) {
      const events = captureStall({ ...baseInput, lane });

      assert.equal(events.length, 1, `no stall event emitted for ${lane}`);
      assert.equal(
        events[0]?.diagnostics?.syncLaneStall?.lane,
        lane,
        `${lane} lost its breakdown`
      );
      assert.equal(
        events[0]?.diagnostics?.syncLaneStall?.kind,
        "cursor_frozen",
        `${lane} lost its stall kind`
      );
    }
  });

  it("ISS-8589: guarantees four fields, and only four, when nothing else was measured", () => {
    const events = captureStall({
      lane: "component_inventory",
      workCompletedSincePrevious: 7,
      durableCursorAgeMs: null,
      deadLetteredCount: 0,
      itemsRemaining: null,
    });

    assert.equal(events.length, 1);
    assert.deepEqual(events[0]?.diagnostics?.syncLaneStall, {
      lane: "component_inventory",
      kind: "cursor_frozen",
      workCompletedSincePrevious: 7,
      deadLetteredCount: 0,
    });
  });

  it("ISS-8590: names the build that produced the stall", () => {
    const events = captureStall(
      {
        ...baseInput,
        kind: SyncLaneStallKind.NoProgress,
        itemsRemaining: 2928,
      },
      "0.16.1814"
    );

    assert.equal(events[0]?.trace?.desktopClientVersion, "0.16.1814");
  });

  it("ISS-8590: omits the build version when this process was never told one", () => {
    const events = captureStall({
      ...baseInput,
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: 2928,
    });

    assert.equal(events.length, 1);
    assert.equal(
      Object.hasOwn(events[0]?.trace ?? {}, "desktopClientVersion"),
      false
    );
  });

  it("ISS-9744: names an outbox count as a live status count and refuses to call it a total", () => {
    const events = captureStall({
      ...baseInput,
      lane: "invocation_parts",
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: 4,
      deadLetteredCount: 15,
      deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
    });

    assert.equal(events.length, 1);
    assert.match(String(events[0]?.message), STATUS_COUNT_RE);
    assert.doesNotMatch(
      String(events[0]?.message),
      BARE_DEAD_LETTERED_RE,
      "the bare, unqualified count is the wording that read as permanent loss"
    );
    assert.equal(
      events[0]?.diagnostics?.syncLaneStall?.deadLetteredBasis,
      SyncLaneDeadLetteredBasis.QueueStatusCount
    );
  });

  it("ISS-9744: says the same thing about the same lane after the count FALLS", () => {
    const events = captureStall({
      ...baseInput,
      lane: "invocation_parts",
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: 4,
      deadLetteredCount: 7,
      deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
    });

    assert.match(String(events[0]?.message), FALLEN_STATUS_COUNT_RE);
    assert.equal(
      events[0]?.diagnostics?.syncLaneStall?.deadLetteredBasis,
      SyncLaneDeadLetteredBasis.QueueStatusCount
    );
  });

  it("ISS-9744: names the component lane's durable id ledger as a different population", () => {
    const events = captureStall({
      ...baseInput,
      lane: "component_inventory",
      workCompletedSincePrevious: 50,
      deadLetteredCount: 4,
      deadLetteredBasis: SyncLaneDeadLetteredBasis.AbandonedIdLedger,
    });

    assert.match(String(events[0]?.message), LEDGER_RE);
    assert.equal(
      events[0]?.diagnostics?.syncLaneStall?.deadLetteredBasis,
      SyncLaneDeadLetteredBasis.AbandonedIdLedger
    );
  });

  it("ISS-9744: reports a lane with no dead-letter state as such, not as a measured zero", () => {
    const events = captureStall({
      ...baseInput,
      lane: "trace_comments",
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: 3,
      deadLetteredCount: 0,
      deadLetteredBasis: SyncLaneDeadLetteredBasis.NoDeadLetterState,
    });

    assert.match(String(events[0]?.message), NO_DEAD_LETTER_STATE_RE);
    assert.doesNotMatch(String(events[0]?.message), BARE_DEAD_LETTERED_RE);
  });

  it("ISS-9744: leaves the basis ABSENT when the producer did not state one", () => {
    const events = captureStall({
      ...baseInput,
      workCompletedSincePrevious: 7,
      deadLetteredCount: 9,
    });

    assert.equal(events.length, 1, "an older producer must not lose its alert");
    assert.match(String(events[0]?.message), UNKNOWN_BASIS_RE);
    assert.equal(
      Object.hasOwn(
        events[0]?.diagnostics?.syncLaneStall ?? {},
        "deadLetteredBasis"
      ),
      false
    );
  });

  it("ISS-9744: does not adopt a basis only a NEWER build knows", () => {
    const events = captureStall({
      ...baseInput,
      workCompletedSincePrevious: 7,
      deadLetteredCount: 9,
      deadLetteredBasis: "cumulative_permanent_loss",
    });

    assert.equal(events.length, 1);
    assert.match(String(events[0]?.message), UNKNOWN_BASIS_RE);
    assert.equal(
      Object.hasOwn(
        events[0]?.diagnostics?.syncLaneStall ?? {},
        "deadLetteredBasis"
      ),
      false
    );
  });

  it("ISS-9744: qualifies the count on a GATE-SHUT stall too, not only the other two kinds", () => {
    const events = captureStall({
      ...baseInput,
      lane: "component_inventory",
      kind: SyncLaneStallKind.GateShutWithBacklog,
      itemsRemaining: 3031,
      deadLetteredCount: 4,
      deadLetteredBasis: SyncLaneDeadLetteredBasis.AbandonedIdLedger,
    });

    assert.equal(events.length, 1);
    assert.match(String(events[0]?.message), GATE_SHUT_RE);
    assert.match(String(events[0]?.message), GATE_SHUT_LEDGER_RE);
    assert.doesNotMatch(String(events[0]?.message), BARE_DEAD_LETTERED_RE);
    assert.equal(
      events[0]?.diagnostics?.syncLaneStall?.deadLetteredBasis,
      SyncLaneDeadLetteredBasis.AbandonedIdLedger
    );
  });

  it("ISS-9744: says nobody counted when the lane had no source key to count against", () => {
    const events = captureStall({
      ...baseInput,
      lane: "invocation_parts",
      kind: SyncLaneStallKind.GateShutWithBacklog,
      itemsRemaining: 3031,
      deadLetteredCount: 0,
      deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
    });

    assert.match(String(events[0]?.message), UNMEASURED_BASIS_RE);
    assert.doesNotMatch(String(events[0]?.message), BARE_DEAD_LETTERED_RE);
    assert.equal(
      events[0]?.diagnostics?.syncLaneStall?.deadLetteredBasis,
      SyncLaneDeadLetteredBasis.Unmeasured
    );
  });

  it("carries no content — only a lane id, counts, and an age", () => {
    const events = captureStall({
      ...baseInput,
      kind: SyncLaneStallKind.NoProgress,
      itemsRemaining: 2928,
    });

    const serialized = JSON.stringify(events);
    assert.equal(serialized.includes("session-"), false);
    assert.equal(serialized.includes("/Users/"), false);
  });
});
