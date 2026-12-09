import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { SyncBurndownStoreSample } from "../src/main/database/sync-burndown-store.js";
import { SyncBurndownLogLevel } from "../src/main/sync/sync-burndown-reporter.js";
import {
  SyncLaneId,
  SyncLaneRemainderBasis,
  SyncLaneStallKind,
} from "../src/shared/sync-burndown-contract.js";
import {
  buildHarness,
  COMPONENT_KEY,
  emptySample,
  type Harness,
  messages,
  refillingSessionOutboxSample,
} from "./sync-burndown-reporter-harness.js";

const REPORTER_RE_12 = /DURABLE CURSOR NOT ADVANCING/;
const REPORTER_RE_13 = /stayed at 2026-08-03T20:56:53\.196Z/;

describe("SyncBurndownReporter — cursor stall (the ISS-5347 shape)", () => {
  function frozenCursorSample(): SyncBurndownStoreSample {
    const sample = emptySample();
    sample.cursorsBySourceKey = {
      [COMPONENT_KEY]: {
        sourceKey: COMPONENT_KEY,
        observedTopUpdatedAt: "2026-08-03T20:56:53.196Z",
        observedIdsAtTopUpdatedAt: [],
        deadLetteredIds: [],
        updatedAt: "2026-08-03T20:57:50.000Z",
        dataRevision: 65,
      },
    };
    return sample;
  }

  it("makes a lane that uploads while its durable cursor stands still visible", async () => {
    const harness = buildHarness({ sample: frozenCursorSample() });
    harness.reporter.start();

    harness.reporter.recordComponentRecordsSent(50);
    await harness.reporter.sampleOnce();
    assert.equal(harness.stalls.length, 0);

    harness.reporter.recordComponentRecordsSent(50);
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    assert.equal(
      harness.stalls.length,
      1,
      "the stall must reach the monitored sink, not only the log"
    );
    assert.equal(harness.stalls[0]?.lane, SyncLaneId.ComponentInventory);
    assert.equal(harness.stalls[0]?.workCompletedSincePrevious, 50);
    const warn = harness.lines.filter(
      (line) => line.level === SyncBurndownLogLevel.Warn
    );
    assert.ok(
      warn.some((line) => REPORTER_RE_12.test(line.message)),
      "and it must be legible in the log"
    );
    assert.match(
      messages(harness.lines),
      REPORTER_RE_13,
      "the frozen position itself is named"
    );
  });

  it("ISS-7401: carries the reported cleared-row count on the stall it still raises", async () => {
    const harness = buildHarness({ sample: refillingSessionOutboxSample(120) });
    harness.reporter.start();
    harness.reporter.recordSessionBatch({
      accepted: true,
      payloadBytes: 4096,
      durablyClearedRows: 40,
    });
    await harness.reporter.sampleOnce();
    harness.reporter.recordSessionBatch({
      accepted: true,
      payloadBytes: 4096,
      durablyClearedRows: 40,
    });
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const sessionStalls = harness.stalls.filter(
      (stall) => stall.lane === SyncLaneId.SessionMetadata
    );
    assert.equal(
      sessionStalls.length,
      1,
      "cleared rows with no known cursor boundary must not disarm the alarm"
    );
    assert.equal(
      sessionStalls[0]?.queueRowsClearedSincePrevious,
      40,
      "and the alert must carry what the lane reported, for triage"
    );
  });

  it("ISS-7401: DOES report a stall at the same flat depth when no row was cleared", async () => {
    const harness = buildHarness({ sample: refillingSessionOutboxSample(120) });
    harness.reporter.start();
    harness.reporter.recordSessionBatch({
      accepted: true,
      payloadBytes: 4096,
      durablyClearedRows: 0,
    });
    await harness.reporter.sampleOnce();
    harness.reporter.recordSessionBatch({
      accepted: true,
      payloadBytes: 4096,
      durablyClearedRows: 0,
    });
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const sessionStalls = harness.stalls.filter(
      (stall) => stall.lane === SyncLaneId.SessionMetadata
    );
    assert.equal(
      sessionStalls.length,
      1,
      "uploads landing while the outbox never shrinks is still a stall"
    );
    assert.equal(sessionStalls[0]?.itemsRemaining, 120);
    assert.strictEqual(
      sessionStalls[0]?.queueRowsClearedSincePrevious,
      0,
      "a REPORTED zero is a measurement and must publish as one"
    );
  });

  it("ISS-7401: leaves the count UNMEASURED when the accepted batch reported none", async () => {
    const harness = buildHarness({ sample: refillingSessionOutboxSample(120) });
    harness.reporter.start();
    harness.reporter.recordSessionBatch({ accepted: true, payloadBytes: 4096 });
    await harness.reporter.sampleOnce();
    harness.reporter.recordSessionBatch({ accepted: true, payloadBytes: 4096 });
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const sessionStalls = harness.stalls.filter(
      (stall) => stall.lane === SyncLaneId.SessionMetadata
    );
    assert.equal(sessionStalls.length, 1, "the alarm is unchanged either way");
    assert.strictEqual(
      sessionStalls[0]?.queueRowsClearedSincePrevious,
      null,
      "an omitted count must not surface as a measured zero"
    );
  });

  it("ISS-7401: a measured window does not leak into the next unmeasured one", async () => {
    const harness = buildHarness({ sample: refillingSessionOutboxSample(120) });
    harness.reporter.start();
    harness.reporter.recordSessionBatch({
      accepted: true,
      payloadBytes: 4096,
      durablyClearedRows: 40,
    });
    await harness.reporter.sampleOnce();
    harness.reporter.recordSessionBatch({ accepted: true, payloadBytes: 4096 });
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const sessionStalls = harness.stalls.filter(
      (stall) => stall.lane === SyncLaneId.SessionMetadata
    );
    assert.strictEqual(
      sessionStalls[0]?.queueRowsClearedSincePrevious,
      null,
      "the previous window's 40 must not be republished on this stall"
    );
  });

  it("stays silent when the cursor advances, even with heavy upload activity", async () => {
    const first = frozenCursorSample();
    const harness = buildHarness({ sample: first });
    harness.reporter.start();
    harness.reporter.recordComponentRecordsSent(500);
    await harness.reporter.sampleOnce();

    const advanced = emptySample();
    advanced.cursorsBySourceKey = {
      [COMPONENT_KEY]: {
        sourceKey: COMPONENT_KEY,
        observedTopUpdatedAt: "2026-08-06T11:59:00.000Z",
        observedIdsAtTopUpdatedAt: [],
        deadLetteredIds: [],
        updatedAt: "2026-08-06T11:59:01.000Z",
        dataRevision: 68,
      },
    };
    harness.setSample(advanced);
    harness.reporter.recordComponentRecordsSent(500);
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    assert.equal(harness.stalls.length, 0);
    assert.doesNotMatch(messages(harness.lines), REPORTER_RE_12);
  });

  it("never flags the lanes that keep no durable cursor by design", async () => {
    const harness = buildHarness({ sample: frozenCursorSample() });
    harness.reporter.start();
    harness.reporter.recordInvocationPartSent();
    await harness.reporter.sampleOnce();
    const draining = emptySample();
    draining.transcript.inFlightFiles = 12;
    draining.cursorsBySourceKey = frozenCursorSample().cursorsBySourceKey;
    harness.setSample(draining);
    harness.reporter.recordInvocationPartSent();
    await harness.reporter.sampleOnce();
    harness.setSample(frozenCursorSample());
    harness.reporter.recordInvocationPartSent();
    await harness.reporter.sampleOnce();
    const transcriptLane = harness.reporter
      .getLatestSnapshot()
      ?.lanes.find((entry) => entry.lane === SyncLaneId.TranscriptArchive);
    harness.reporter.stop();

    const flagged = harness.stalls.map((stall) => stall.lane);
    assert.equal(
      flagged.includes(SyncLaneId.InvocationParts),
      false,
      "the invocation lane's position lives in its own cursors table, not sync_state"
    );
    assert.equal(
      flagged.includes(SyncLaneId.TranscriptArchive),
      false,
      "the transcript lane's durable state is a per-file byte offset, not a watermark"
    );

    assert.equal(
      transcriptLane?.tracksDurableCursor,
      false,
      "the transcript lane must state it keeps no sync_state watermark"
    );
  });

  it("stays silent for a quiet lane whose cursor simply has nothing to record", async () => {
    const harness = buildHarness({ sample: frozenCursorSample() });
    harness.reporter.start();
    await harness.reporter.sampleOnce();
    await harness.reporter.sampleOnce();
    harness.reporter.stop();
    assert.equal(
      harness.stalls.length,
      0,
      "no work completed means no evidence the cursor should have moved"
    );
  });

  it("raises the monitored signal once per stall episode, then re-arms after recovery", async () => {
    const harness = buildHarness({ sample: frozenCursorSample() });
    harness.reporter.start();
    for (let pass = 0; pass < 4; pass += 1) {
      harness.reporter.recordComponentRecordsSent(10);
      await harness.reporter.sampleOnce();
    }
    assert.equal(
      harness.stalls.length,
      1,
      "a multi-pass stall is one alert, not one per interval"
    );

    const advanced = emptySample();
    advanced.cursorsBySourceKey = {
      [COMPONENT_KEY]: {
        sourceKey: COMPONENT_KEY,
        observedTopUpdatedAt: "2026-08-06T11:00:00.000Z",
        observedIdsAtTopUpdatedAt: [],
        deadLetteredIds: [],
        updatedAt: "2026-08-06T11:00:01.000Z",
        dataRevision: 68,
      },
    };
    harness.setSample(advanced);
    harness.reporter.recordComponentRecordsSent(10);
    await harness.reporter.sampleOnce();

    harness.setSample(advanced);
    harness.reporter.recordComponentRecordsSent(10);
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    assert.equal(
      harness.stalls.length,
      2,
      "a stall that recurs after a genuine advance must alert again"
    );
  });

  it("raises a SECOND alert for one unbroken stall when work alternates", async () => {
    const harness = buildHarness({ sample: frozenCursorSample() });
    harness.reporter.start();

    for (let pass = 0; pass < 2; pass += 1) {
      harness.reporter.recordComponentRecordsSent(10);
      await harness.reporter.sampleOnce();
    }
    assert.equal(harness.stalls.length, 1, "the episode is open");

    await harness.reporter.sampleOnce();
    assert.equal(
      harness.stalls.length,
      1,
      "a quiet sample raises nothing of its own"
    );

    harness.reporter.recordComponentRecordsSent(10);
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    assert.equal(
      harness.stalls.length,
      2,
      "today one unbroken stall pages twice across an idle gap — the 'once per episode' guarantee does not survive alternating work"
    );
  });

  it("refuses a non-finite or negative cleared-row count and leaves the window unmeasured", async () => {
    const harness = buildHarness({ sample: refillingSessionOutboxSample(120) });
    harness.reporter.start();
    for (const durablyClearedRows of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -5,
    ]) {
      harness.reporter.recordSessionBatch({
        accepted: true,
        payloadBytes: 4096,
        durablyClearedRows,
      });
    }
    await harness.reporter.sampleOnce();
    harness.reporter.recordSessionBatch({
      accepted: true,
      payloadBytes: 4096,
      durablyClearedRows: Number.NaN,
    });
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const stall = harness.stalls.find(
      (entry) => entry.lane === SyncLaneId.SessionMetadata
    );
    assert.strictEqual(
      stall?.queueRowsClearedSincePrevious,
      null,
      "three refused values must not add up to a measured zero"
    );
  });

  it("refuses a non-finite or negative payload size rather than tallying it", async () => {
    const harness = buildHarness({ sample: refillingSessionOutboxSample(120) });
    harness.reporter.start();
    for (const payloadBytes of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      harness.reporter.recordSessionBatch({ accepted: true, payloadBytes });
    }
    await harness.reporter.sampleOnce();
    const lane = harness.reporter
      .getLatestSnapshot()
      ?.lanes.find((entry) => entry.lane === SyncLaneId.SessionMetadata);
    harness.reporter.stop();

    assert.equal(
      lane?.bytesSentSincePrevious,
      0,
      "a refused size must contribute nothing — NaN would poison every later total"
    );
  });

  it("today ADMITS a fractional cleared-row count onto the alert", async () => {
    const harness = buildHarness({ sample: refillingSessionOutboxSample(120) });
    harness.reporter.start();
    harness.reporter.recordSessionBatch({
      accepted: true,
      payloadBytes: 4096,
      durablyClearedRows: 1.5,
    });
    await harness.reporter.sampleOnce();
    harness.reporter.recordSessionBatch({
      accepted: true,
      payloadBytes: 4096,
      durablyClearedRows: 1.5,
    });
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const stall = harness.stalls.find(
      (entry) => entry.lane === SyncLaneId.SessionMetadata
    );
    assert.equal(
      stall?.queueRowsClearedSincePrevious,
      1.5,
      "1.5 rows cannot have been deleted; the guard admits it and the alert states it as measured"
    );
  });

  it("today ADMITS a cleared-row count past MAX_SAFE_INTEGER onto the alert", async () => {
    const harness = buildHarness({ sample: refillingSessionOutboxSample(120) });
    harness.reporter.start();
    harness.reporter.recordSessionBatch({
      accepted: true,
      payloadBytes: 4096,
      durablyClearedRows: Number.MAX_SAFE_INTEGER + 2,
    });
    await harness.reporter.sampleOnce();
    harness.reporter.recordSessionBatch({
      accepted: true,
      payloadBytes: 4096,
      durablyClearedRows: Number.MAX_SAFE_INTEGER + 2,
    });
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const stall = harness.stalls.find(
      (entry) => entry.lane === SyncLaneId.SessionMetadata
    );
    assert.ok(
      (stall?.queueRowsClearedSincePrevious ?? 0) > Number.MAX_SAFE_INTEGER,
      "a magnitude no outbox can hold is admitted and published as a measurement"
    );
  });

  it("refuses a non-finite, negative or zero component count", async () => {
    const harness = buildHarness({ sample: frozenCursorSample() });
    harness.reporter.start();
    for (const count of [Number.NaN, -3, 0]) {
      harness.reporter.recordComponentRecordsSent(count);
    }
    await harness.reporter.sampleOnce();
    const lane = harness.reporter
      .getLatestSnapshot()
      ?.lanes.find((entry) => entry.lane === SyncLaneId.ComponentInventory);
    harness.reporter.stop();

    assert.equal(
      lane?.workCompletedSincePrevious,
      0,
      "refused counts must leave the stall detector's input at zero, not poison it"
    );
    assert.equal(
      harness.stalls.length,
      0,
      "and no work completed means no fabricated cursor stall"
    );
  });

  it("today ADMITS a fractional component count into the stall detector's input", async () => {
    const harness = buildHarness({ sample: frozenCursorSample() });
    harness.reporter.start();
    harness.reporter.recordComponentRecordsSent(2.5);
    await harness.reporter.sampleOnce();
    const lane = harness.reporter
      .getLatestSnapshot()
      ?.lanes.find((entry) => entry.lane === SyncLaneId.ComponentInventory);
    harness.reporter.stop();

    assert.equal(lane?.workCompletedSincePrevious, 2.5);
  });
});

describe("SyncBurndownReporter — no-progress stall (ISS-5973)", () => {
  function stalledSessionSample(): SyncBurndownStoreSample {
    const sample = emptySample();
    sample.sessionOutbox = {
      pending: 2928,
      readyPending: 2928,
      deadLettered: 0,
      withheld: 0,
      oldestPendingSinceIso: "2026-08-09T14:20:15.000Z",
      unmeasuredRows: 0,
      parkedPending: 0,
      remainderBasis: SyncLaneRemainderBasis.Counted,
    };
    return sample;
  }

  const sessionStalls = (harness: Harness) =>
    harness.stalls.filter((stall) => stall.lane === SyncLaneId.SessionMetadata);

  it("raises a monitored stall for a running lane that delivers nothing", async () => {
    const harness = buildHarness({ sample: stalledSessionSample() });
    harness.reporter.start();

    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    const stalls = sessionStalls(harness);
    assert.equal(
      stalls.length,
      1,
      "a lane delivering nothing must reach the monitored sink, once per episode"
    );
    assert.equal(stalls[0]?.workCompletedSincePrevious, 0);
    assert.equal(stalls[0]?.itemsRemaining, 2928);
    assert.strictEqual(stalls[0]?.queueRowsClearedSincePrevious, null);
  });

  it("does not raise while the whole backlog is inside its backoff window", async () => {
    const sample = stalledSessionSample();
    sample.sessionOutbox = { ...sample.sessionOutbox, readyPending: 0 };
    const harness = buildHarness({ sample });
    harness.reporter.start();

    for (let pass = 0; pass < 6; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    assert.equal(sessionStalls(harness).length, 0);
  });

  it("does not page on the first eligible sample after the backoff window clears", async () => {
    const deferred = stalledSessionSample();
    deferred.sessionOutbox = { ...deferred.sessionOutbox, readyPending: 0 };
    const harness = buildHarness({ sample: deferred });
    harness.reporter.start();

    for (let pass = 0; pass < 6; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    assert.equal(
      sessionStalls(harness).length,
      0,
      "the deferred window itself must stay silent (the pre-existing guarantee)"
    );

    harness.setSample(stalledSessionSample());
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    assert.equal(
      sessionStalls(harness).length,
      0,
      "one eligible sample is not three; the deferred window must not have pre-loaded the counter"
    );
  });

  it("does not pre-load the counter on the very FIRST sample when it is deferred", async () => {
    const deferred = stalledSessionSample();
    deferred.sessionOutbox = { ...deferred.sessionOutbox, readyPending: 0 };
    const harness = buildHarness({ sample: deferred });
    harness.reporter.start();

    await harness.reporter.sampleOnce();

    harness.setSample(stalledSessionSample());
    await harness.reporter.sampleOnce();
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    assert.equal(
      sessionStalls(harness).length,
      0,
      "two eligible samples is not three — the single deferred sample must not have counted"
    );
  });

  it("still raises once three ELIGIBLE zero-work samples accrue after a deferral", async () => {
    const deferred = stalledSessionSample();
    deferred.sessionOutbox = { ...deferred.sessionOutbox, readyPending: 0 };
    const harness = buildHarness({ sample: deferred });
    harness.reporter.start();

    for (let pass = 0; pass < 6; pass += 1) {
      await harness.reporter.sampleOnce();
    }

    harness.setSample(stalledSessionSample());
    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    const stalls = sessionStalls(harness);
    assert.equal(
      stalls.length,
      1,
      "a lane that is genuinely eligible and delivering nothing must still page"
    );
    assert.equal(stalls[0]?.workCompletedSincePrevious, 0);
    assert.equal(stalls[0]?.itemsRemaining, 2928);
  });

  it("carries the lower-bound flag into the monitored stall", async () => {
    const sample = emptySample();
    sample.invocationOutbox = {
      ...sample.invocationOutbox,
      pendingTemplateSessions: 200,
      pendingTemplateSessionsTruncated: true,
    };
    const harness = buildHarness({ sample });
    harness.reporter.start();

    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    const stall = harness.stalls.find(
      (entry) => entry.lane === SyncLaneId.InvocationParts
    );
    assert.equal(stall?.itemsRemaining, 200);
    assert.equal(
      stall?.itemsRemainingIsLowerBound,
      true,
      "the capped probe's floor was dropped — the alert presents 200 as exact"
    );
  });

  it("does not raise before the threshold, so one quiet sample is not an alert", async () => {
    const harness = buildHarness({ sample: stalledSessionSample() });
    harness.reporter.start();

    await harness.reporter.sampleOnce();
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    assert.equal(sessionStalls(harness).length, 0);
  });

  it("does not raise NO-PROGRESS for a lane whose gate is shut rather than stalled", async () => {
    const harness = buildHarness({
      sample: stalledSessionSample(),
      running: false,
    });
    harness.reporter.start();

    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    assert.equal(
      sessionStalls(harness).filter(
        (stall) => stall.kind === SyncLaneStallKind.NoProgress
      ).length,
      0,
      "no-progress describes a RUNNING lane; a gated one must never borrow its wording"
    );
    assert.deepEqual(
      sessionStalls(harness).map((stall) => stall.kind),
      [SyncLaneStallKind.GateShutWithBacklog],
      "the gated lane is reported once, under its own kind (ISS-8768)"
    );
  });

  it("clears the latch on a compute-target switch, so the new target re-reports", async () => {
    const harness = buildHarness({ sample: stalledSessionSample() });
    harness.reporter.start();

    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    assert.equal(sessionStalls(harness).length, 1);

    harness.setComputeTargetId("ct-2");
    for (let pass = 0; pass < 5; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    assert.equal(
      sessionStalls(harness).length,
      2,
      "the new target's stall must be reported under its own identity"
    );
  });

  it("clears the latch across stop/start, so a fresh run re-reports", async () => {
    const harness = buildHarness({ sample: stalledSessionSample() });
    harness.reporter.start();
    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    assert.equal(sessionStalls(harness).length, 1);

    harness.reporter.stop();
    harness.reporter.start();
    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    assert.equal(
      sessionStalls(harness).length,
      2,
      "a restarted reporter must not inherit the previous run's latch"
    );
  });

  it("re-arms after the lane drains, so a later stall is reported again", async () => {
    const harness = buildHarness({ sample: stalledSessionSample() });
    harness.reporter.start();

    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    assert.equal(sessionStalls(harness).length, 1);

    harness.setSample(emptySample());
    await harness.reporter.sampleOnce();
    harness.setSample(stalledSessionSample());
    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    assert.equal(
      sessionStalls(harness).length,
      2,
      "the latch must re-arm after a genuine drain, not suppress the next episode"
    );
  });
});
