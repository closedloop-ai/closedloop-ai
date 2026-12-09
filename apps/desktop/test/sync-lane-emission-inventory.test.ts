import assert from "node:assert/strict";
import {
  SyncLane,
  SyncPayloadShaping,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import { ComponentSyncSendOutcome } from "../src/main/agent-sync/agent-component-sync-dead-letter.js";
import { reportSyncAttemptFailure } from "../src/main/agent-sync/sync-failure-diagnostic.js";
import {
  componentInventoryBatchEvent,
  componentRecoveryBatchEvent,
  invocationPartBatchEvent,
  permanentSkipSyncReason,
  transcriptArchiveBatchEvent,
} from "../src/main/agent-sync/sync-lane-cloud-health.js";
import {
  type DesktopSyncBatchEventInput,
  DesktopSyncBatchOutcome,
} from "../src/main/telemetry/app-otel-runtime.js";
import { SPAN_PRODUCING_SYNC_LANES } from "./support/sync-lane-span-producers.js";

const BATCH_ID = "0191f0a0-0000-7000-8000-000000000001";

function sessionMetadataFailureEvents(): DesktopSyncBatchEventInput[] {
  const emitted: DesktopSyncBatchEventInput[] = [];
  const outcomes = [
    DesktopSyncBatchOutcome.Failure,
    DesktopSyncBatchOutcome.DeadLetter,
  ] as const;
  for (const outcome of outcomes) {
    reportSyncAttemptFailure(
      {
        emitTelemetry: (event) => emitted.push(event),
        writeDurableRecord: () => undefined,
      },
      {
        batchId: BATCH_ID,
        lane: SyncLane.SessionMetadata,
        outcome,
        reason: SyncReason.IngestionFailed,
        payloadBytes: 512,
        sessionIds: ["session-1"],
        payloadShaping: SyncPayloadShaping.Whole,
      }
    );
  }
  return emitted;
}

const LANE_FAILURE_EMISSIONS: Record<
  SyncLane,
  (() => readonly DesktopSyncBatchEventInput[]) | null
> = {
  [SyncLane.SessionMetadata]: sessionMetadataFailureEvents,
  [SyncLane.InvocationParts]: () => [
    invocationPartBatchEvent({ kind: "unavailable", status: 401 }),
    invocationPartBatchEvent({ kind: "retry", error: "boom", status: 500 }),
  ],
  [SyncLane.TranscriptArchive]: () => [
    transcriptArchiveBatchEvent({ failed: true }),
    transcriptArchiveBatchEvent({
      failed: true,
      dead: true,
      reason: permanentSkipSyncReason(TranscriptSkipReason.SourceGone),
    }),
  ],
  [SyncLane.ComponentInventory]: () => [
    componentInventoryBatchEvent({
      laneFailureReason: SyncReason.TransportUnavailable,
    }),
    componentInventoryBatchEvent({
      rejectedReason: SyncReason.ValidationFailed,
      deadLettered: true,
      deadLetteredCount: 4,
    }),
    componentRecoveryBatchEvent(
      ComponentSyncSendOutcome.BatchRejected,
      SyncReason.ValidationFailed
    ),
  ],
  [SyncLane.TraceComments]: null,
};

test("ISS-8589: every lane's enumerated producer names BOTH its lane and a reason on every failure and dead-letter event it emits", () => {
  for (const [lane, produceEvents] of Object.entries(LANE_FAILURE_EMISSIONS)) {
    if (produceEvents === null) {
      continue;
    }
    const events = produceEvents();
    assert.ok(
      events.length > 0,
      `${lane} contributed no failure event to the inventory`
    );
    for (const event of events) {
      assert.notEqual(
        event.outcome,
        DesktopSyncBatchOutcome.Success,
        `${lane} produced a success event where a failure was asked for`
      );
      assert.equal(
        event.lane,
        lane,
        `${lane} emitted a ${event.outcome} event no monitor can attribute to a lane`
      );
      assert.notEqual(
        event.reason,
        undefined,
        `${lane} emitted a ${event.outcome} event with no sync.reason`
      );
    }
  }
});

test("ISS-8589: the inventory covers the contract's whole lane set", () => {
  assert.deepEqual(
    new Set(Object.keys(LANE_FAILURE_EMISSIONS)),
    new Set([
      "session_metadata",
      "invocation_parts",
      "transcript_archive",
      "component_inventory",
      "trace_comments",
    ])
  );
});

test("ISS-10375: only a lane with no span producer may skip the sweep", () => {
  const skipped = Object.entries(LANE_FAILURE_EMISSIONS)
    .filter(([, produceEvents]) => produceEvents === null)
    .map(([lane]) => lane);
  assert.deepEqual(
    new Set(skipped),
    new Set(
      Object.values(SyncLane).filter(
        (lane) => !SPAN_PRODUCING_SYNC_LANES.includes(lane)
      )
    )
  );
});
