import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FreshestSessionLagAnomaly,
  resolveFreshestSessionLagMs,
  resolveFreshestUpdatedAtMs,
} from "../src/main/agent-sync/agent-session-freshness-lag.js";
import {
  type AcceptedAckDeps,
  type AcceptedAckInput,
  processAcceptedAck,
} from "../src/main/agent-sync/agent-session-sync-accepted-ack.js";
import {
  DesktopSyncBatchOutcome,
  type SessionSyncBatchEvent,
} from "../src/main/telemetry/app-otel-runtime.js";
import {
  flushAgentSessionSync,
  makeServiceCapturingSyncTelemetry,
  runWithMockedNow,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const PINNED_NOW_MS = Date.parse("2026-06-08T12:20:00.000Z");
const FRESHEST_UPDATED_AT = "2026-06-08T12:04:30.000Z";
const STALEST_UPDATED_AT = "2026-06-08T11:50:00.000Z";
const EXPECTED_LAG_MS = 930_000;

describe("resolveFreshestUpdatedAtMs", () => {
  it("returns the NEWEST readable updatedAt on the wire, not the first or the oldest", () => {
    expect(
      resolveFreshestUpdatedAtMs([
        makeSyncedSession("stale", STALEST_UPDATED_AT),
        makeSyncedSession("fresh", FRESHEST_UPDATED_AT),
        makeSyncedSession("middling", "2026-06-08T12:00:30.000Z"),
      ])
    ).toBe(Date.parse(FRESHEST_UPDATED_AT));
  });

  it("skips an unreadable updatedAt rather than letting it poison the batch", () => {
    expect(
      resolveFreshestUpdatedAtMs([
        makeSyncedSession("corrupt", "not-a-timestamp"),
        makeSyncedSession("fresh", FRESHEST_UPDATED_AT),
      ])
    ).toBe(Date.parse(FRESHEST_UPDATED_AT));
  });

  it("returns null when NO session carried a readable updatedAt", () => {
    expect(
      resolveFreshestUpdatedAtMs([
        makeSyncedSession("corrupt", "not-a-timestamp"),
        makeSyncedSession("also-corrupt", ""),
      ])
    ).toBeNull();
  });
});

describe("resolveFreshestSessionLagMs", () => {
  it("measures the lag to the confirmation clock", () => {
    expect(
      resolveFreshestSessionLagMs({
        freshestUpdatedAtMs: Date.parse(FRESHEST_UPDATED_AT),
        confirmedAtMs: PINNED_NOW_MS,
      })
    ).toEqual({ lagMs: EXPECTED_LAG_MS });
  });

  it("reports an unreadable batch instead of substituting a timestamp", () => {
    expect(
      resolveFreshestSessionLagMs({
        freshestUpdatedAtMs: null,
        confirmedAtMs: PINNED_NOW_MS,
      })
    ).toEqual({
      lagMs: null,
      anomaly: FreshestSessionLagAnomaly.UnreadableUpdatedAt,
    });
  });

  it("reports a backward clock step instead of clamping it to a lag of 0", () => {
    expect(
      resolveFreshestSessionLagMs({
        freshestUpdatedAtMs: PINNED_NOW_MS + 60_000,
        confirmedAtMs: PINNED_NOW_MS,
      })
    ).toEqual({
      lagMs: null,
      anomaly: FreshestSessionLagAnomaly.FutureUpdatedAt,
    });
  });

  it("stays silent when the producer measured nothing at all", () => {
    expect(
      resolveFreshestSessionLagMs({
        freshestUpdatedAtMs: undefined,
        confirmedAtMs: PINNED_NOW_MS,
      })
    ).toEqual({ lagMs: null });
  });
});

describe("processAcceptedAck freshness attribute", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(PINNED_NOW_MS);
    return () => {
      vi.useRealTimers();
    };
  });

  it("carries the lag on a batch the server confirmed whole, and raises nothing", async () => {
    const { events, anomalies } = await driveAcceptedAck();

    expect(events).toEqual([
      {
        outcome: DesktopSyncBatchOutcome.Success,
        payloadBytes: 4096,
        latencyMs: 120,
        freshestSessionLagMs: EXPECTED_LAG_MS,
        durablyClearedRows: 2,
      },
    ]);
    expect(anomalies).toEqual([]);
  });

  it("omits the lag when the echo confirmed only some of the sent rows", async () => {
    const { events } = await driveAcceptedAck({
      acceptedSessionIds: ["fresh"],
    });

    expect(events).toHaveLength(2);
    expect(successEvent(events)).not.toHaveProperty("freshestSessionLagMs");
  });

  it("omits the lag on a NON-final chunk, whose session is not yet whole upstream", async () => {
    const { events } = await driveAcceptedAck({
      ids: ["fresh"],
      acceptedSessionIds: ["fresh"],
      hasMoreChunks: true,
      remainingChunks: 2,
    });

    expect(events).toEqual([
      {
        outcome: DesktopSyncBatchOutcome.Success,
        payloadBytes: 4096,
        latencyMs: 120,
        durablyClearedRows: 0,
      },
    ]);
  });

  it("omits the lag and raises the monitored anomaly when no row had a readable timestamp", async () => {
    const { events, anomalies } = await driveAcceptedAck({
      freshestUpdatedAtMs: null,
    });

    expect(anomalies).toEqual([FreshestSessionLagAnomaly.UnreadableUpdatedAt]);
    expect(successEvent(events)).not.toHaveProperty("freshestSessionLagMs");
  });

  it("omits the lag and raises the monitored anomaly when the freshest row is in the future", async () => {
    const { events, anomalies } = await driveAcceptedAck({
      freshestUpdatedAtMs: PINNED_NOW_MS + 60_000,
    });

    expect(anomalies).toEqual([FreshestSessionLagAnomaly.FutureUpdatedAt]);
    expect(successEvent(events)).not.toHaveProperty("freshestSessionLagMs");
  });
});

describe("agent-session sync lane freshness wiring", () => {
  it("emits the real lag of the batch it actually sent (ISS-7496)", async () => {
    const capture: { sync: SessionSyncBatchEvent[] } = { sync: [] };
    const source = new FakeSyncSource([
      makeSyncedSession("fresh", FRESHEST_UPDATED_AT),
      makeSyncedSession("stale", STALEST_UPDATED_AT),
    ]);

    await runWithMockedNow(async () => {
      const service = makeServiceCapturingSyncTelemetry(
        source,
        () => Promise.resolve({ accepted: true as const }),
        capture
      );
      service.start();
      await flushAgentSessionSync();
      await flushAgentSessionSync();
      service.stop();
    }, PINNED_NOW_MS);

    const success = capture.sync.filter(
      (event) => event.outcome === DesktopSyncBatchOutcome.Success
    );
    expect(success).toHaveLength(1);
    expect(success[0]?.freshestSessionLagMs).toBe(EXPECTED_LAG_MS);
  });
});

async function driveAcceptedAck(
  overrides: Partial<AcceptedAckInput> = {}
): Promise<{ events: SessionSyncBatchEvent[]; anomalies: string[] }> {
  const events: SessionSyncBatchEvent[] = [];
  const anomalies: string[] = [];
  const input: AcceptedAckInput = {
    syncMode: "incremental",
    ids: ["fresh", "stale"],
    sessionCount: 2,
    payloadBytes: 4096,
    latencyMs: 120,
    hasMoreChunks: false,
    remainingChunks: null,
    acceptedSessionIds: ["fresh", "stale"],
    freshestUpdatedAtMs: Date.parse(FRESHEST_UPDATED_AT),
    ...overrides,
  };
  await processAcceptedAck(input, {
    ...acceptedAckDeps(),
    emitTelemetry: (event) => events.push(event),
    reportFreshnessAnomaly: (anomaly) => anomalies.push(anomaly),
  });
  return { events, anomalies };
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
