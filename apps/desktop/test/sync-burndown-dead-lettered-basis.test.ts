import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { SyncBurndownStoreSample } from "../src/main/database/sync-burndown-store.js";
import {
  CloudReadDeadLetteredBasis,
  CloudSyncBacklogState,
  resolveCloudSyncBacklog,
  totalCloudReadDeadLettered,
  unknownCloudReadReadiness,
} from "../src/shared/cloud-read-readiness-contract.js";
import {
  classifyLaneDrainState,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  SyncLaneId,
  SyncLaneRemainderBasis,
} from "../src/shared/sync-burndown-contract.js";
import {
  burndownLane,
  burndownSnapshot,
  projectConsentedReadiness,
} from "./helpers/sync-burndown-fixtures.js";
import {
  buildHarness,
  COMPONENT_KEY,
  emptySample,
  type LoggedLine,
} from "./sync-burndown-reporter-harness.js";

const OUTBOX_BASIS_RE = /deadLettered=(\d+) \(queue_status_count\)/;

function laneLines(lines: LoggedLine[], lane: string): string[] {
  return lines
    .map((line) => line.message)
    .filter(
      (message) =>
        message.startsWith(`[${lane}]`) && message.includes("deadLettered=")
    );
}

function outboxDeadLetteredSeries(lines: LoggedLine[], lane: string): number[] {
  const series: number[] = [];
  for (const message of laneLines(lines, lane)) {
    const match = OUTBOX_BASIS_RE.exec(message);
    if (match?.[1] !== undefined) {
      series.push(Number(match[1]));
    }
  }
  return series;
}

function invocationSample(deadLettered: number): SyncBurndownStoreSample {
  const sample = emptySample();
  sample.invocationOutbox.pending = 4;
  sample.invocationOutbox.readyPending = 4;
  sample.invocationOutbox.pendingParts = 4;
  sample.invocationOutbox.deadLettered = deadLettered;
  sample.invocationOutbox.oldestPendingSinceIso = "2026-08-06T11:00:00.000Z";
  return sample;
}

function unscopedSample(): SyncBurndownStoreSample {
  const sample = emptySample();
  sample.sessionOutbox.remainderBasis = SyncLaneRemainderBasis.Unqueried;
  sample.invocationOutbox.remainderBasis = SyncLaneRemainderBasis.Unqueried;
  sample.componentInventory = {
    rowsRemaining: null,
    deadLetteredCount: 0,
    remainderBasis: SyncLaneRemainderBasis.Unqueried,
  };
  return sample;
}

function componentSample(deadLetteredCount: number): SyncBurndownStoreSample {
  const sample = emptySample();
  sample.componentInventory = {
    rowsRemaining: 12,
    deadLetteredCount,
    remainderBasis: SyncLaneRemainderBasis.Counted,
  };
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

describe("ISS-9744: the burn-down states which quantity deadLetteredCount is", () => {
  it("reports an outbox count that FALLS between samples, still labelled a live status count", async () => {
    const harness = buildHarness({ sample: invocationSample(13) });
    harness.reporter.start();
    await harness.reporter.sampleOnce();
    harness.setSample(invocationSample(7));
    await harness.reporter.sampleOnce();
    harness.setSample(invocationSample(5));
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    assert.deepEqual(
      outboxDeadLetteredSeries(harness.lines, SyncLaneId.InvocationParts),
      [13, 7, 5],
      "the reported count must follow the population DOWN — a gauge, not a tally"
    );
  });

  it("keeps the outbox basis fixed while the count moves, so the two cannot be confused", async () => {
    const harness = buildHarness({ sample: invocationSample(13) });
    harness.reporter.start();
    await harness.reporter.sampleOnce();
    harness.setSample(invocationSample(5));
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const lines = laneLines(harness.lines, SyncLaneId.InvocationParts);
    assert.equal(lines.length, 2);
    assert.ok(
      lines.every((message) =>
        message.includes(`(${SyncLaneDeadLetteredBasis.QueueStatusCount})`)
      ),
      "both samples must name the same basis"
    );
  });

  it("carries the outbox basis on the MONITORED stall, not only in the log line", async () => {
    const harness = buildHarness({ sample: invocationSample(13) });
    harness.reporter.start();
    await harness.reporter.sampleOnce();
    harness.setSample(invocationSample(7));
    await harness.reporter.sampleOnce();
    harness.setSample(invocationSample(5));
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const stall = harness.stalls.find(
      (report) => report.lane === SyncLaneId.InvocationParts
    );
    assert.ok(stall, "the no-progress stall must reach the monitored sink");
    assert.equal(stall.deadLetteredCount, 5);
    assert.equal(
      stall.deadLetteredBasis,
      SyncLaneDeadLetteredBasis.QueueStatusCount
    );
  });

  it("reports the component lane's durable abandoned-id ledger as its own basis", async () => {
    const harness = buildHarness({ sample: componentSample(4) });
    harness.reporter.start();
    harness.reporter.recordComponentRecordsSent(50);
    await harness.reporter.sampleOnce();
    harness.reporter.recordComponentRecordsSent(50);
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const lines = laneLines(harness.lines, SyncLaneId.ComponentInventory);
    assert.ok(lines.length > 0);
    assert.ok(
      lines.every((message) =>
        message.includes(
          `deadLettered=4 (${SyncLaneDeadLetteredBasis.AbandonedIdLedger})`
        )
      ),
      "the ledger lane must never be labelled a queue status count"
    );

    const stall = harness.stalls.find(
      (report) => report.lane === SyncLaneId.ComponentInventory
    );
    assert.ok(stall, "the cursor stall must reach the monitored sink");
    assert.equal(
      stall.deadLetteredBasis,
      SyncLaneDeadLetteredBasis.AbandonedIdLedger
    );
  });

  it("reports UNMEASURED for a lane whose store read was never scoped to a key", async () => {
    const harness = buildHarness({ sample: unscopedSample() });
    harness.setSourceKeys({ session: null, invocation: null, component: null });
    harness.reporter.start();
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    for (const lane of [
      SyncLaneId.SessionMetadata,
      SyncLaneId.InvocationParts,
      SyncLaneId.ComponentInventory,
    ]) {
      const lines = laneLines(harness.lines, lane);
      assert.ok(lines.length > 0, `no burn-down line for ${lane}`);
      assert.ok(
        lines.every((message) =>
          message.includes(`(${SyncLaneDeadLetteredBasis.Unmeasured})`)
        ),
        `${lane} must not claim a measurement it never took`
      );
    }
  });

  it("keeps UNMEASURED apart from a lane that looked and counted zero", async () => {
    const harness = buildHarness({ sample: unscopedSample() });
    harness.setSourceKeys({ invocation: null });
    harness.reporter.start();
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const invocation = laneLines(harness.lines, SyncLaneId.InvocationParts);
    const session = laneLines(harness.lines, SyncLaneId.SessionMetadata);
    assert.ok(invocation.length > 0 && session.length > 0);
    assert.ok(
      invocation.every((message) =>
        message.includes(
          `deadLettered=0 (${SyncLaneDeadLetteredBasis.Unmeasured})`
        )
      )
    );
    assert.ok(
      session.every((message) =>
        message.includes(
          `deadLettered=0 (${SyncLaneDeadLetteredBasis.QueueStatusCount})`
        )
      )
    );
  });
});

describe("ISS-9744: the readiness projection preserves the dead-letter basis", () => {
  it("carries EACH lane's own basis through, not one lane's answer for all", () => {
    const projected = projectConsentedReadiness({
      importComplete: true,
      snapshot: burndownSnapshot([
        burndownLane({
          lane: SyncLaneId.InvocationParts,
          state: SyncLaneDrainState.DrainedWithDeadLetters,
          deadLetteredCount: 5,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
        }),
        burndownLane({
          lane: SyncLaneId.ComponentInventory,
          state: SyncLaneDrainState.DrainedWithDeadLetters,
          deadLetteredCount: 4,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.AbandonedIdLedger,
        }),
        burndownLane({
          lane: SyncLaneId.TranscriptArchive,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.NoDeadLetterState,
        }),
      ]),
    });

    assert.deepEqual(
      projected.lanes.map((lane) => [lane.lane, lane.deadLetteredBasis]),
      [
        [
          SyncLaneId.InvocationParts,
          SyncLaneDeadLetteredBasis.QueueStatusCount,
        ],
        [
          SyncLaneId.ComponentInventory,
          SyncLaneDeadLetteredBasis.AbandonedIdLedger,
        ],
        [
          SyncLaneId.TranscriptArchive,
          SyncLaneDeadLetteredBasis.NoDeadLetterState,
        ],
      ],
      "the projection must not relabel a lane's count as a population it never counted"
    );
  });

  it("reports a structural zero beside an UNREAD lane as a floor, not a measured total", () => {
    const projected = projectConsentedReadiness({
      importComplete: true,
      snapshot: burndownSnapshot([
        burndownLane({
          lane: SyncLaneId.SessionMetadata,
          state: SyncLaneDrainState.IdleNotRunning,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
        }),
        burndownLane({
          lane: SyncLaneId.TranscriptArchive,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.NoDeadLetterState,
        }),
      ]),
    });

    assert.deepEqual(totalCloudReadDeadLettered(projected), {
      count: 0,
      basis: CloudReadDeadLetteredBasis.PartiallyUnmeasured,
    });
  });

  it("marks a positive total a FLOOR when one lane was never read", () => {
    const projected = projectConsentedReadiness({
      importComplete: true,
      snapshot: burndownSnapshot([
        burndownLane({
          lane: SyncLaneId.InvocationParts,
          state: SyncLaneDrainState.DrainedWithDeadLetters,
          deadLetteredCount: 5,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
        }),
        burndownLane({
          lane: SyncLaneId.ComponentInventory,
          state: SyncLaneDrainState.IdleNotRunning,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
        }),
      ]),
    });

    assert.deepEqual(totalCloudReadDeadLettered(projected), {
      count: 5,
      basis: CloudReadDeadLetteredBasis.PartiallyUnmeasured,
    });
  });

  it("calls a total MEASURED only when every lane established its contribution", () => {
    const projected = projectConsentedReadiness({
      importComplete: true,
      snapshot: burndownSnapshot([
        burndownLane({
          lane: SyncLaneId.InvocationParts,
          state: SyncLaneDrainState.DrainedWithDeadLetters,
          deadLetteredCount: 5,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
        }),
        burndownLane({
          lane: SyncLaneId.ComponentInventory,
          state: SyncLaneDrainState.DrainedWithDeadLetters,
          deadLetteredCount: 4,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.AbandonedIdLedger,
        }),
        burndownLane({
          lane: SyncLaneId.TranscriptArchive,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.NoDeadLetterState,
        }),
      ]),
    });

    assert.deepEqual(totalCloudReadDeadLettered(projected), {
      count: 9,
      basis: CloudReadDeadLetteredBasis.Measured,
    });
  });

  it("reports UNMEASURED when no lane established anything", () => {
    const allUnread = projectConsentedReadiness({
      importComplete: true,
      snapshot: burndownSnapshot([
        burndownLane({
          lane: SyncLaneId.SessionMetadata,
          state: SyncLaneDrainState.IdleNotRunning,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
        }),
        burndownLane({
          lane: SyncLaneId.InvocationParts,
          state: SyncLaneDrainState.IdleNotRunning,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
        }),
      ]),
    });

    assert.deepEqual(totalCloudReadDeadLettered(allUnread), {
      count: 0,
      basis: CloudReadDeadLetteredBasis.Unmeasured,
    });
    assert.deepEqual(totalCloudReadDeadLettered(unknownCloudReadReadiness()), {
      count: 0,
      basis: CloudReadDeadLetteredBasis.Unmeasured,
    });
  });

  it("hands the reconciled basis to the whole-app backlog beside the count", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsentedReadiness({
        importComplete: true,
        snapshot: burndownSnapshot([
          burndownLane({
            lane: SyncLaneId.InvocationParts,
            state: SyncLaneDrainState.DrainedWithDeadLetters,
            deadLetteredCount: 1,
            deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
          }),
          burndownLane({
            lane: SyncLaneId.ComponentInventory,
            state: SyncLaneDrainState.IdleNotRunning,
            deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
          }),
        ]),
      })
    );

    assert.equal(backlog.deadLetteredCount, 1);
    assert.equal(
      backlog.deadLetteredBasis,
      CloudReadDeadLetteredBasis.PartiallyUnmeasured
    );
  });

  it("keeps the basis ALONE out of the drain verdict, so an unlabelled build still settles", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsentedReadiness({
        importComplete: true,
        snapshot: burndownSnapshot([
          burndownLane({
            lane: SyncLaneId.SessionMetadata,
            deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
          }),
          burndownLane({
            lane: SyncLaneId.InvocationParts,
            deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
          }),
        ]),
      }),
      { strictLaneReadiness: true }
    );

    assert.equal(backlog.state, CloudSyncBacklogState.Drained);
    assert.equal(
      backlog.deadLetteredBasis,
      CloudReadDeadLetteredBasis.Unmeasured
    );
  });
});

describe("ISS-9807: a lane the store never read cannot reach drained", () => {
  function emptyOpenLane(deadLetteredBasis: SyncLaneDeadLetteredBasis | null) {
    return {
      started: true,
      gateOpen: true,
      resumeBlocked: false,
      itemsRemaining: 0,
      deadLetteredCount: 0,
      deadLetteredBasis,
      unmeasuredRows: 0,
    };
  }

  it("classifies an UNMEASURED lane remaining_unknown, and a measured one drained", () => {
    assert.equal(
      classifyLaneDrainState(
        emptyOpenLane(SyncLaneDeadLetteredBasis.Unmeasured)
      ),
      SyncLaneDrainState.RemainingUnknown
    );
    for (const basis of [
      SyncLaneDeadLetteredBasis.QueueStatusCount,
      SyncLaneDeadLetteredBasis.AbandonedIdLedger,
      SyncLaneDeadLetteredBasis.NoDeadLetterState,
    ]) {
      assert.equal(
        classifyLaneDrainState(emptyOpenLane(basis)),
        SyncLaneDrainState.Drained,
        `${basis} is a measurement and must still drain`
      );
    }
    assert.equal(
      classifyLaneDrainState(emptyOpenLane(null)),
      SyncLaneDrainState.Drained
    );
  });

  it("reaches the lane through the reporter: a gate-open lane with no source key is remaining_unknown", async () => {
    const harness = buildHarness({ sample: unscopedSample() });
    harness.setSourceKeys({ session: null, invocation: null, component: null });
    harness.reporter.start();
    await harness.reporter.sampleOnce();
    harness.reporter.stop();

    const session = harness.lines
      .map((line) => line.message)
      .filter((message) =>
        message.startsWith(`[${SyncLaneId.SessionMetadata}]`)
      );
    assert.ok(session.length > 0, "no line for the session lane");
    assert.ok(
      session.every((message) => !message.includes("fully synced to cloud")),
      "a lane nobody read must not be reported fully synced"
    );
  });

  it("refuses the whole-app drained verdict, on the default AND strict paths, on one unmeasured lane", () => {
    const snapshot = projectConsentedReadiness({
      importComplete: true,
      snapshot: burndownSnapshot([
        burndownLane({
          lane: SyncLaneId.SessionMetadata,
          state: SyncLaneDrainState.RemainingUnknown,
          deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
        }),
        burndownLane({ lane: SyncLaneId.InvocationParts }),
        burndownLane({ lane: SyncLaneId.TranscriptArchive }),
        burndownLane({ lane: SyncLaneId.ComponentInventory }),
      ]),
    });

    for (const strictLaneReadiness of [false, true]) {
      const backlog = resolveCloudSyncBacklog(snapshot, {
        strictLaneReadiness,
      });
      assert.equal(
        backlog.state,
        CloudSyncBacklogState.Unknown,
        `strict=${strictLaneReadiness}: a never-read lane is unknown, not drained`
      );
      assert.notEqual(backlog.state, CloudSyncBacklogState.Drained);
    }
    const measured = projectConsentedReadiness({
      importComplete: true,
      snapshot: burndownSnapshot([
        burndownLane({ lane: SyncLaneId.SessionMetadata }),
        burndownLane({ lane: SyncLaneId.InvocationParts }),
        burndownLane({ lane: SyncLaneId.TranscriptArchive }),
        burndownLane({ lane: SyncLaneId.ComponentInventory }),
      ]),
    });
    assert.equal(
      resolveCloudSyncBacklog(measured).state,
      CloudSyncBacklogState.Drained
    );
  });
});
