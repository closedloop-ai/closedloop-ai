import { SyncPayloadShaping } from "@closedloop-ai/telemetry-contract/sync";
import { DESKTOP_AGENT_SESSION_SYNC_REQUEST_MAX_BYTES } from "@repo/api/src/types/agent-session-sync-limits";
import { describe, expect, it } from "vitest";
import {
  type AcceptedAckDeps,
  type AcceptedAckInput,
  processAcceptedAck,
} from "../src/main/agent-sync/agent-session-sync-accepted-ack.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  prepareAgentSessionPayload,
  tilingStrippedSessionIds,
} from "../src/main/agent-sync/agent-session-sync-payload.js";
import {
  DesktopSyncBatchOutcome,
  type SessionSyncBatchEvent,
} from "../src/main/telemetry/app-otel-runtime.js";
import {
  leakedSyncTelemetryKeys,
  makeServiceWithIdentity,
  makeSessionWithLargeTiling,
  settleSelfContinuedDrain,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const EVENTS_FORCING_A_SPLIT = 3000;

const COMPUTE_TARGET_ID = "compute-target-iss7265";

const DELIVERY_COST = { payloadBytes: 4096, latencyMs: 120 };

const CLEARED_ONE_ROW = { durablyClearedRows: 1 };

describe("tilingStrippedSessionIds", () => {
  it("names the stripped sessions in the id space the ack echo speaks", () => {
    expect(
      tilingStrippedSessionIds([
        makeSyncedSession("clean", "2026-06-08T12:00:00.000Z"),
        {
          ...makeSyncedSession("stripped", "2026-06-08T12:00:00.000Z"),
          activitySegmentRowsStripped: true,
        },
      ])
    ).toEqual(["stripped"]);
  });
});

describe("processAcceptedAck tiling-strip attributes", () => {
  it("reports the strip on a delivery the server confirmed", async () => {
    const events = await driveAcceptedAck({
      tilingStrippedSessionIds: ["stripped"],
    });

    expect(events).toEqual([
      {
        outcome: DesktopSyncBatchOutcome.Success,
        ...DELIVERY_COST,
        ...CLEARED_ONE_ROW,
        payloadShaping: SyncPayloadShaping.TilingStripped,
        tilingStrippedSessionCount: 1,
      },
    ]);
  });

  it("stays silent for a delivery that legitimately carried no tiling", async () => {
    const events = await driveAcceptedAck({ tilingStrippedSessionIds: [] });

    expect(events).toEqual([
      {
        outcome: DesktopSyncBatchOutcome.Success,
        ...DELIVERY_COST,
        ...CLEARED_ONE_ROW,
      },
    ]);
  });

  it("stays silent for a caller that measured nothing at all", async () => {
    const events = await driveAcceptedAck({
      tilingStrippedSessionIds: undefined,
    });

    expect(events).toEqual([
      {
        outcome: DesktopSyncBatchOutcome.Success,
        ...DELIVERY_COST,
        ...CLEARED_ONE_ROW,
      },
    ]);
  });

  it("counts the stripped rows the server CONFIRMED, not the ones that were sent", async () => {
    const events = await driveAcceptedAck({
      ids: ["stripped", "also-stripped"],
      acceptedSessionIds: ["stripped"],
      tilingStrippedSessionIds: ["stripped", "also-stripped"],
    });

    expect(successEvent(events).tilingStrippedSessionCount).toBe(1);
  });

  it("omits the strip when the echo confirmed none of the stripped rows", async () => {
    const events = await driveAcceptedAck({
      ids: ["clean", "stripped"],
      acceptedSessionIds: ["clean"],
      tilingStrippedSessionIds: ["stripped"],
    });

    expect(events).toHaveLength(2);
    expect(successEvent(events)).toEqual({
      outcome: DesktopSyncBatchOutcome.Success,
      ...DELIVERY_COST,
      ...CLEARED_ONE_ROW,
    });
  });

  it("defers the strip to the FINAL chunk rather than repeating it per chunk", async () => {
    const nonFinal = await driveAcceptedAck({
      ids: ["stripped"],
      acceptedSessionIds: ["stripped"],
      tilingStrippedSessionIds: ["stripped"],
      hasMoreChunks: true,
      remainingChunks: 2,
    });
    expect(nonFinal).toEqual([
      {
        outcome: DesktopSyncBatchOutcome.Success,
        ...DELIVERY_COST,
        durablyClearedRows: 0,
      },
    ]);

    const final = await driveAcceptedAck({
      ids: ["stripped"],
      acceptedSessionIds: ["stripped"],
      tilingStrippedSessionIds: ["stripped"],
      hasMoreChunks: false,
    });
    expect(successEvent(final).tilingStrippedSessionCount).toBe(1);
  });

  it("carries no session id or content out to telemetry", async () => {
    const events = await driveAcceptedAck({
      tilingStrippedSessionIds: ["stripped"],
    });

    expect(leakedSyncTelemetryKeys(events)).toEqual([]);
  });
});

describe("a stripped session that must ALSO chunk", () => {
  it("stamps the strip on EVERY part, which is why the report is final-chunk-gated", () => {
    const prepared = prepareAgentSessionPayload(
      makeStrippedSessionThatMustAlsoChunk("stripped-and-chunked"),
      DESKTOP_AGENT_SESSION_SYNC_REQUEST_MAX_BYTES,
      undefined,
      undefined,
      false
    );
    if (prepared.kind !== "chunked") {
      throw new Error(`expected a chunked fallback, got ${prepared.kind}`);
    }
    const parts = [prepared.firstChunk, ...prepared.remainingChunks];

    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.activitySegmentRowsStripped).toBe(true);
      expect(part.activitySegmentRows).toBeUndefined();
    }
    expect(tilingStrippedSessionIds(parts)).toHaveLength(parts.length);
  });
});

describe("agent-session sync lane tiling-strip delivery wiring", () => {
  it("reports the strip of the batch it actually delivered", async () => {
    const { success } = await runSyncLane([
      makeSessionWithLargeTiling("big-tiling"),
    ]);

    expect(success.length).toBeGreaterThan(0);
    const delivered = success.at(-1);
    expect(delivered?.tilingStrippedSessionCount).toBe(1);
    expect(delivered?.payloadShaping).toBe(SyncPayloadShaping.TilingStripped);
  });

  it("reports nothing for a lane whose sessions never had a tiling", async () => {
    const { success } = await runSyncLane([
      makeSyncedSession("no-tiling", "2026-06-08T12:00:00.000Z"),
    ]);

    expect(success.length).toBeGreaterThan(0);
    for (const event of success) {
      expect(event).not.toHaveProperty("tilingStrippedSessionCount");
      expect(event).not.toHaveProperty("payloadShaping");
    }
  });
});

function makeStrippedSessionThatMustAlsoChunk(id: string): SyncedAgentSession {
  return {
    ...makeSessionWithLargeTiling(id),
    events: Array.from({ length: EVENTS_FORCING_A_SPLIT }, (_, index) => ({
      externalEventId: `${id}-event-${index}`,
      eventType: "ToolUse",
      toolName: "Read",
      createdAt: "2026-06-08T12:00:00.000Z",
    })),
  };
}

async function runSyncLane(
  sessions: ConstructorParameters<typeof FakeSyncSource>[0]
): Promise<{ success: SessionSyncBatchEvent[] }> {
  const capture: { sync: SessionSyncBatchEvent[] } = { sync: [] };
  const source = new FakeSyncSource(sessions);
  const service = makeServiceWithIdentity(
    source,
    () => Promise.resolve({ accepted: true as const }),
    COMPUTE_TARGET_ID,
    capture
  );
  service.start();
  try {
    await settleSelfContinuedDrain(service);
  } finally {
    service.stop();
  }
  return {
    success: capture.sync.filter(
      (event) => event.outcome === DesktopSyncBatchOutcome.Success
    ),
  };
}

async function driveAcceptedAck(
  overrides: Partial<AcceptedAckInput> = {}
): Promise<SessionSyncBatchEvent[]> {
  const events: SessionSyncBatchEvent[] = [];
  const ids = overrides.ids ?? ["stripped"];
  const input: AcceptedAckInput = {
    syncMode: "incremental",
    sessionCount: ids.length,
    hasMoreChunks: false,
    remainingChunks: null,
    acceptedSessionIds: ids,
    ...DELIVERY_COST,
    ...overrides,
    ids,
  };
  await processAcceptedAck(input, {
    ...acceptedAckDeps(),
    emitTelemetry: (event) => events.push(event),
  });
  return events;
}

function acceptedAckDeps(): AcceptedAckDeps {
  return {
    rowState: {
      timeoutCountById: new Map(),
      rateLimitedCountById: new Map(),
      unknownAckReasonCountById: new Map(),
      ingestionFailedCountById: new Map(),
      laneStalledSinceMsById: new Map(),
      validationFailedCountById: new Map(),
      ackOmittedCountById: new Map(),
      validationBisectIds: new Set(),
      transportErrorCountById: new Map(),
      clearTransportTimeoutBudgetFor: () => undefined,
      nextRetryAfterMs: new Map(),
      deadLetterCountById: new Map(),
      chunkValidationCycleById: new Map(),
      ackOmittedCycleById: new Map(),
      deadLetteredIds: new Map(),
    },
    clearOutboxDurably: (ids) =>
      Promise.resolve({ cleared: true, deletedRowCount: ids.length }),
    sourceStateGeneration: () => 0,
    isStarted: () => true,
    isCurrentSourceIdentity: () => true,
    dequeue: () => undefined,
    clearLaneGiveUp: () => undefined,
    persistCursorIfCaughtUp: () => undefined,
    applyBoundedFold: () => undefined,
    deadLetteredCount: () => 0,
    resetDeadLetterRevisitAfterDrainedAck: () => undefined,
    queueSizes: () => ({ incremental: 0, backfill: 0 }),
    discardPendingChunkTail: () => undefined,
    schedulePendingPartDrain: () => undefined,
    scheduleImmediateDrainIfReadyWorkRemains: () => undefined,
    emitTelemetry: () => undefined,
    logInfo: () => undefined,
    logError: () => undefined,
  };
}

function successEvent(events: SessionSyncBatchEvent[]): SessionSyncBatchEvent {
  const success = events.filter(
    (event) => event.outcome === DesktopSyncBatchOutcome.Success
  );
  if (success.length !== 1) {
    throw new Error(
      `expected exactly one Success batch event, got ${success.length} of ${events.length}`
    );
  }
  return success[0];
}
