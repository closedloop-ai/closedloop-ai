import assert from "node:assert/strict";
import { test } from "vitest";
import {
  BACKFILL_SESSION_BATCH_SIZE,
  DEAD_LETTER_RETRY_BASE_MS,
  DEAD_LETTER_RETRY_MAX_MS,
  deadLetterRetryDelayMs,
  MAX_CONSECUTIVE_TRANSPORT_ERRORS,
  MAX_CONSECUTIVE_VALIDATION_FAILED,
  MAX_OBSERVED_TOP_IDS,
  RATE_LIMIT_BACKOFF_MS,
  SESSION_LANE_STALL_CEILING_MS,
  SESSION_LANE_STALL_RETRY_MS,
  SESSION_PAYLOAD_BYTE_CAP,
  VALIDATION_FAILED_BACKOFF_MS,
} from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import type {
  AgentSessionSyncBatch,
  AgentSessionSyncTransportPayload,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import { maxSessionPayloadBytesForBatch } from "../src/main/agent-sync/agent-session-sync-envelope-reserve.js";
import {
  type AgentSessionPayloadPreparer,
  estimateAgentSessionSyncBatchBytes,
  estimateSessionPayloadBytes,
  prepareAgentSessionPayload,
} from "../src/main/agent-sync/agent-session-sync-payload.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import {
  buildAgentComponentSyncSourceKey,
  buildAgentSessionSyncSourceKey,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import {
  type DesktopSyncBatchEventInput,
  DesktopSyncBatchOutcome,
} from "../src/main/telemetry/app-otel-runtime.js";
import { acceptedResult } from "./agent-session-sync-component-test-utils.js";
import {
  flushAgentSessionSync,
  leakedSyncTelemetryKeys,
  makeIdleSession,
  makeMetadataHeavyChunkCandidate,
  makeOversizedSession,
  makeService,
  makeServiceCapturingSyncTelemetry,
  makeServiceWithIdentity,
  makeSessionWithLargeTiling,
  makeUnchunkableOversizedSession,
  PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS,
  ResettingSyncSource,
  ROUNDS_PAST_EVERY_FAILURE_BUDGET,
  runWithMockedNow,
  settleSelfContinuedDrain,
  UnhydratableFlaggingSyncSource,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

test("agent-session sync batches source sessions and dequeues accepted backfill", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("session-1", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("session-2", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("session-3", "2026-06-08T12:03:00.000Z"),
    makeSyncedSession("session-4", "2026-06-08T12:04:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeService(source, async (batch) => {
    sent.push(batch);
    return { accepted: true };
  });

  service.start();
  for (let i = 0; i < 5; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
  service.stop();

  assert.deepEqual(
    sent.map((batch) =>
      batch.sessions.map((session) => session.externalSessionId)
    ),
    [["session-4", "session-3", "session-2", "session-1"]]
  );
  assert.equal(
    sent[0].sessionCount,
    4,
    "the batch envelope declares the packed session count"
  );
  assert.equal(
    sent[0].wantsAcceptedSessionIds,
    true,
    "the batch opts in to the acceptedSessionIds echo"
  );
});

test("agent-session sync chunks oversized sessions and sends remaining chunks before dequeue", async () => {
  const source = new FakeSyncSource([makeOversizedSession("oversized")]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeService(source, async (batch) => {
    sent.push(batch);
    return { accepted: true };
  });

  service.start();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.ok(sent.length >= 2, "expected oversized payload to be split");
  assert.ok(
    sent.every((batch) => batch.sessions.length === 1),
    "chunked batches carry one session chunk"
  );
  assert.ok(
    sent.every(
      (batch) =>
        estimateAgentSessionSyncBatchBytes(batch) <= SESSION_PAYLOAD_BYTE_CAP
    ),
    "every chunked batch stays under the payload cap"
  );
  assert.deepEqual(
    sent.map((batch) => batch.sessions[0].externalSessionId),
    Array.from({ length: sent.length }, () => "oversized")
  );
});

test("ISS-4578 (P1 #11): a transport throw while draining the pending chunk tail discards the tail so the session re-prepares from chunk 0", async () => {
  const bigEvents = Array.from({ length: 12_000 }, (_, index) => ({
    externalEventId: `oversized-event-${index}`,
    eventType: "ToolUse",
    toolName: "Read",
    createdAt: "2026-06-08T12:00:00.000Z",
  }));
  const source = new FakeSyncSource([
    makeSyncedSession("oversized", "2026-06-08T12:00:00.000Z", bigEvents),
  ]);
  const attempts: { index: number; threw: boolean }[] = [];
  const sent: AgentSessionSyncBatch[] = [];
  let hasThrownOnce = false;
  const service = makeService(source, async (batch) => {
    const chunkIndex = batch.sessions[0]?.chunk?.index ?? 0;
    if (!hasThrownOnce && chunkIndex === 1) {
      hasThrownOnce = true;
      attempts.push({ index: chunkIndex, threw: true });
      throw new Error("socket dropped mid-drain");
    }
    attempts.push({ index: chunkIndex, threw: false });
    sent.push(batch);
    return { accepted: true };
  });

  service.start();
  await flushAgentSessionSync();
  for (let tick = 0; tick < 10; tick++) {
    service.refresh();
    await flushAgentSessionSync();
  }
  service.stop();

  assert.ok(hasThrownOnce, "the drain throw must have fired");
  const throwAt = attempts.findIndex((attempt) => attempt.threw);
  assert.ok(throwAt >= 0, "an attempt must have thrown");
  const nextAfterThrow = attempts[throwAt + 1];
  assert.ok(nextAfterThrow, "the session must retry after the drain throw");
  assert.equal(
    nextAfterThrow.index,
    0,
    "the first attempt after the drain throw restarts from chunk 0 (tail discarded), not a mid-tail resume"
  );
  const finalSequenceStart = sent.findLastIndex(
    (batch) => (batch.sessions[0]?.chunk?.index ?? 0) === 0
  );
  const deliveredEventIds = new Set(
    sent
      .slice(finalSequenceStart)
      .flatMap((batch) =>
        batch.sessions[0].events.map((event) => event.externalEventId)
      )
  );
  assert.equal(
    deliveredEventIds.size,
    12_000,
    "the re-prepared sequence delivers every event — no chunk permanently dropped"
  );
});

test("ISS-4578 (davetho P1): an activity-chunking capability downgrade between prep and send defers the batch (no partial tiling shipped)", async () => {
  const session = makeSessionWithLargeTiling("chunk-tiling");
  const source = new FakeSyncSource([session]);
  const sent: AgentSessionSyncBatch[] = [];
  let activityChunkingReads = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    isSyncActivityChunkingSupported: () => {
      activityChunkingReads += 1;
      return activityChunkingReads === 1;
    },
    sendBatch: async (batch) => {
      sent.push(batch);
      return { accepted: true };
    },
  });

  service.start();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.ok(
    activityChunkingReads >= 2,
    "the capability must be re-read after prep, not only captured once"
  );
  assert.equal(
    sent.length,
    0,
    "a downgrade between prep and send must DEFER the activity-chunked batch, not ship a partial tiling"
  );
});

test("agent-session sync dead-letters unchunkable oversized sessions locally", async () => {
  const source = new FakeSyncSource([
    makeUnchunkableOversizedSession("oversized", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("healthy-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeService(source, async (batch) => {
    sent.push(batch);
    return { accepted: true };
  });

  service.start();
  for (let i = 0; i < 3; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
  service.stop();

  assert.equal(sent.length, 1);
  assert.deepEqual(
    sent[0].sessions.map((session) => session.externalSessionId),
    ["healthy-session"]
  );
  assert.deepEqual(source.loadSyncedSessionIds, [["healthy-session"]]);
  assert.ok(
    estimateAgentSessionSyncBatchBytes(sent[0]) <= SESSION_PAYLOAD_BYTE_CAP
  );
});

test("FEA-2718: does not skip a session the retired unhydratable gate would have flagged", async () => {
  const source = new UnhydratableFlaggingSyncSource([
    makeSyncedSession("big-events-slim-metadata", "2026-06-08T12:00:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeService(source, async (batch) => {
    sent.push(batch);
    return { accepted: true };
  });

  service.start();
  for (let i = 0; i < 3; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
  service.stop();

  assert.equal(
    source.findLocallyUnhydratableCallCount,
    0,
    "the retired raw-event-data unhydratable gate must never be consulted"
  );
  assert.deepEqual(
    sent.flatMap((batch) =>
      batch.sessions.map((session) => session.externalSessionId)
    ),
    ["big-events-slim-metadata"],
    "the session syncs instead of being dead-lettered by the removed gate"
  );
});

test("FEA-3287: withholds an idle (phantom) session from cloud sync without dead-lettering it", async () => {
  const source = new FakeSyncSource([
    makeIdleSession("phantom-1", "2026-06-08T12:01:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeService(source, async (batch) => {
    sent.push(batch);
    return { accepted: true };
  });

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(sent.length, 0, "no phantom session is ever uploaded");
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "a deferred phantom is not dead-lettered"
  );
});

test("FEA-3287: uploads only the substantive sessions from a mixed batch", async () => {
  const source = new FakeSyncSource([
    makeIdleSession("phantom-a", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("real-session", "2026-06-08T12:02:00.000Z"),
    makeIdleSession("phantom-b", "2026-06-08T12:03:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeService(source, async (batch) => {
    sent.push(batch);
    return { accepted: true };
  });

  service.start();
  for (let i = 0; i < 3; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
  service.stop();

  assert.deepEqual(
    sent.flatMap((batch) =>
      batch.sessions.map((session) => session.externalSessionId)
    ),
    ["real-session"],
    "only the substantive session uploads; phantoms are withheld"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "withheld phantoms are deferred, not dead-lettered"
  );
});

test("FEA-3287: a deferred phantom syncs once it becomes substantive (no data loss)", async () => {
  const source = new FakeSyncSource([
    makeIdleSession("late-bloomer", "2026-06-08T12:01:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeService(source, async (batch) => {
    sent.push(batch);
    return { accepted: true };
  });

  service.start();
  await flushAgentSessionSync();
  assert.equal(sent.length, 0, "the phantom is withheld while idle");

  source.upsert(makeSyncedSession("late-bloomer", "2026-06-08T12:05:00.000Z"));
  service.refresh();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(
    sent.flatMap((batch) =>
      batch.sessions.map((session) => session.externalSessionId)
    ),
    ["late-bloomer"],
    "the now-substantive session re-enters the cursor and uploads"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "it was never dead-lettered, so the later sync is not suppressed"
  );
});

test("FEA-1995: accepted batch emits one success sync.* event with latency", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("session-1", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => ({ accepted: true }),
    { sync }
  );

  service.start();
  for (let i = 0; i < 3; i += 1) {
    await flushAgentSessionSync();
  }
  service.stop();

  assert.equal(sync.length, 1);
  assert.equal(sync[0].outcome, DesktopSyncBatchOutcome.Success);
  assert.ok(
    typeof sync[0].payloadBytes === "number" && sync[0].payloadBytes > 0,
    "success event carries a positive payload byte count"
  );
  assert.ok(
    typeof sync[0].latencyMs === "number" && sync[0].latencyMs >= 0,
    "success event carries a non-negative latency"
  );
  assert.equal(sync[0].reason, undefined);
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-1995: transient (sub-threshold) ack failure emits a failure outcome and keeps PostHog path", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("session-1", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  let postHogFailures = 0;
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.AckTimeout,
    }),
    {
      sync,
      batchOutcome: () => {
        postHogFailures += 1;
      },
    }
  );

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(sync.length, 1);
  assert.equal(sync[0].outcome, DesktopSyncBatchOutcome.Failure);
  assert.ok(
    typeof sync[0].latencyMs === "number" && sync[0].latencyMs >= 0,
    "failure event carries a measured latency"
  );
  assert.equal(sync[0].reason, DesktopAgentSessionsAckReason.AckTimeout);
  assert.equal(postHogFailures, 1);
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("ISS-8605: sustained ack timeouts never escalate to a dead_letter outcome", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("timeout-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.AckTimeout,
    }),
    { sync }
  );

  const rounds = 6;
  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    for (let i = 1; i < rounds; i += 1) {
      advance(PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS);
      service.refresh();
      await flushAgentSessionSync();
    }
  });
  service.stop();

  assert.equal(sync.length, rounds);
  assert.deepEqual(
    sync.map((event) => event.outcome),
    Array.from({ length: rounds }, () => DesktopSyncBatchOutcome.Failure),
    "every attempt past the retired 3-strike cap is still a plain failure"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "and the row is still on the queue, not abandoned"
  );
  assert.deepEqual(
    sync.map((event) => event.reason),
    Array.from(
      { length: rounds },
      () => DesktopAgentSessionsAckReason.AckTimeout
    )
  );
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-1995: locally oversized session emits dead_letter with payload but no latency", async () => {
  const source = new FakeSyncSource([
    makeUnchunkableOversizedSession("oversized", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("healthy-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => ({ accepted: true }),
    { sync }
  );

  service.start();
  for (let i = 0; i < 3; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
  service.stop();

  const deadLetters = sync.filter(
    (event) => event.outcome === DesktopSyncBatchOutcome.DeadLetter
  );
  assert.ok(
    deadLetters.length >= 1,
    "the oversized local session dead-letters"
  );
  for (const deadLetter of deadLetters) {
    assert.equal(
      deadLetter.latencyMs,
      undefined,
      "pre-send dead-letter omits latency"
    );
    assert.equal(
      deadLetter.reason,
      "locally_oversized",
      "FEA-3426: an over-cap-after-chunking drop reports locally_oversized"
    );
    assert.ok(
      typeof deadLetter.payloadBytes === "number",
      "dead-letter still reports the offending payload size"
    );
  }
  assert.ok(
    sync.some((event) => event.outcome === DesktopSyncBatchOutcome.Success)
  );
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-4014: a session whose payload prep hangs/times out is bounded and dead-lettered, not retried forever", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("stuck-prep-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  let prepAttempts = 0;
  let sendAttempts = 0;
  const preparePayloads: AgentSessionPayloadPreparer = () => {
    prepAttempts += 1;
    return Promise.reject(
      new Error("agent-session payload worker timed out after 30000ms")
    );
  };
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    preparePayloads,
    sendBatch: async () => {
      sendAttempts += 1;
      return { accepted: true };
    },
    onSyncBatchTelemetry: (event) => {
      sync.push(event);
    },
  });

  service.start();
  await flushAgentSessionSync();
  for (let i = 1; i < MAX_CONSECUTIVE_TRANSPORT_ERRORS; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }

  assert.equal(
    prepAttempts,
    MAX_CONSECUTIVE_TRANSPORT_ERRORS,
    "a hung/timed-out prep is bounded — it does not throw forever"
  );
  assert.equal(
    sendAttempts,
    0,
    "a batch whose prep never completes is never sent"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    1,
    "the un-preparable session is dead-lettered once the budget is reached"
  );
  assert.equal(service.getSyncProgress().pendingIncrementalSessions, 0);
  assert.equal(service.getSyncProgress().pendingBackfillSessions, 0);
  service.stop();

  assert.deepEqual(
    sync.map((event) => event.outcome),
    [
      ...Array.from(
        { length: MAX_CONSECUTIVE_TRANSPORT_ERRORS - 1 },
        () => DesktopSyncBatchOutcome.Failure
      ),
      DesktopSyncBatchOutcome.DeadLetter,
    ]
  );
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-4014: one session's prep failure dead-letters only the offender, not its healthy batch siblings", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("healthy-session", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("stuck-session", "2026-06-08T12:02:00.000Z"),
  ]);
  const sentSessionIds: string[] = [];
  const preparePayloads: AgentSessionPayloadPreparer = async (sessions) => {
    const stuck = sessions.some(
      (session) => session.externalSessionId === "stuck-session"
    );
    if (stuck) {
      throw new Error("agent-session payload worker timed out after 30000ms");
    }
    return sessions.map((session) => ({
      kind: "session",
      session,
      payloadBytes: Buffer.byteLength(JSON.stringify(session)),
    }));
  };
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    preparePayloads,
    sendBatch: async (batch) => {
      for (const session of batch.sessions) {
        sentSessionIds.push(session.externalSessionId);
      }
      return { accepted: true };
    },
  });

  service.start();
  await flushAgentSessionSync();
  for (let i = 1; i < MAX_CONSECUTIVE_TRANSPORT_ERRORS; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
  for (let i = 0; i < 3; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }

  assert.deepEqual(
    sentSessionIds,
    ["healthy-session"],
    "the healthy sibling is uploaded, never dead-lettered with the offender"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    1,
    "only the offending session is dead-lettered"
  );
  assert.equal(service.getSyncProgress().pendingBackfillSessions, 0);
  service.stop();
});

test("FEA-3364: a persistently throwing transport send is bounded and dead-lettered instead of retrying forever", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("transport-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  let sendAttempts = 0;
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => {
      sendAttempts += 1;
      throw new Error("socket hang up");
    },
    { sync }
  );

  service.start();
  await flushAgentSessionSync();
  for (let i = 1; i < MAX_CONSECUTIVE_TRANSPORT_ERRORS; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }

  assert.equal(sendAttempts, MAX_CONSECUTIVE_TRANSPORT_ERRORS);
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    1,
    "the batch is dead-lettered once the transport-error threshold is reached"
  );

  assert.deepEqual(
    sync.map((event) => event.outcome),
    [
      ...Array.from(
        { length: MAX_CONSECUTIVE_TRANSPORT_ERRORS - 1 },
        () => DesktopSyncBatchOutcome.Failure
      ),
      DesktopSyncBatchOutcome.DeadLetter,
    ]
  );
  assert.deepEqual(
    sync.map((event) => event.reason),
    Array.from(
      { length: MAX_CONSECUTIVE_TRANSPORT_ERRORS },
      () => "transport_error"
    )
  );

  service.refresh();
  await flushAgentSessionSync();
  service.stop();
  assert.equal(
    sendAttempts,
    MAX_CONSECUTIVE_TRANSPORT_ERRORS,
    "a dead-lettered transport batch is not re-sent on the next tick"
  );
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-3364: a local serialization/prep throw is dead-lettered immediately", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("serialize-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  let sendAttempts = 0;
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => {
      sendAttempts += 1;
      throw new TypeError("Converting circular structure to JSON");
    },
    { sync }
  );

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(
    sendAttempts,
    1,
    "a serialization failure dead-letters on the first throw"
  );
  assert.deepEqual(
    sync.map((event) => event.outcome),
    [DesktopSyncBatchOutcome.DeadLetter]
  );
  assert.equal(sync[0].reason, "transport_error");
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-3366: repeated validation_failed acks escalate to a dead_letter outcome", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("invalid-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
    }),
    { sync }
  );

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    for (let i = 1; i < MAX_CONSECUTIVE_VALIDATION_FAILED; i += 1) {
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
    }
  });
  service.stop();

  assert.equal(sync.length, MAX_CONSECUTIVE_VALIDATION_FAILED);
  assert.deepEqual(
    sync.map((event) => event.outcome),
    [
      ...Array.from(
        { length: MAX_CONSECUTIVE_VALIDATION_FAILED - 1 },
        () => DesktopSyncBatchOutcome.Failure
      ),
      DesktopSyncBatchOutcome.DeadLetter,
    ]
  );
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-3366: a transient validation_failed recovers within the retry budget", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("flaky-session", "2026-06-08T12:00:00.000Z"),
  ]);
  let rejecting = true;
  const acceptedBatches: AgentSessionSyncTransportPayload[] = [];
  const service = makeService(source, async (batch) => {
    if (rejecting) {
      return {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.ValidationFailed,
      };
    }
    acceptedBatches.push(batch);
    return { accepted: true };
  });

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    for (let i = 1; i < MAX_CONSECUTIVE_VALIDATION_FAILED; i += 1) {
      assert.equal(
        service.getSyncProgress().deadLetteredSessions,
        0,
        "the session is deferred, not dead-lettered, while the budget remains"
      );
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
    }
    rejecting = false;
    advance(VALIDATION_FAILED_BACKOFF_MS + 1);
    service.refresh();
    await flushAgentSessionSync();
  });
  service.stop();

  assert.equal(
    acceptedBatches.length,
    1,
    "the recovered session was re-sent and accepted by the cloud"
  );
  assert.deepEqual(
    acceptedBatches[0].sessions.map((session) => session.externalSessionId),
    ["flaky-session"]
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "a session that recovers within its budget is never dead-lettered"
  );
});

test("ISS-8605: sustained rate_limited acks never escalate to a dead_letter outcome", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("rate-limited-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.RateLimited,
    }),
    { sync }
  );

  const rounds = 10;
  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    for (let i = 1; i < rounds; i += 1) {
      advance(PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS);
      service.refresh();
      await flushAgentSessionSync();
    }
  });
  service.stop();

  assert.equal(sync.length, rounds);
  assert.deepEqual(
    sync.map((event) => event.outcome),
    Array.from({ length: rounds }, () => DesktopSyncBatchOutcome.Failure)
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "no number of per-target throttles may abandon a row"
  );
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-3792: transport_unavailable acks defer forever and NEVER dead-letter (distinct from rate_limited)", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("transport-flap-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.TransportUnavailable,
    }),
    { sync }
  );

  const attempts = 8;
  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    for (let i = 1; i < attempts; i += 1) {
      advance(PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS);
      service.refresh();
      await flushAgentSessionSync();
    }
  });
  service.stop();

  assert.equal(sync.length, attempts);
  assert.deepEqual(
    sync.map((event) => event.outcome),
    Array.from({ length: attempts }, () => DesktopSyncBatchOutcome.Failure)
  );
  assert.deepEqual(
    sync.map((event) => event.reason),
    Array.from(
      { length: attempts },
      () => DesktopAgentSessionsAckReason.TransportUnavailable
    )
  );
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-3363: a dead-lettered session is re-enqueued after its retry-after window and reaches the cloud", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("stranded-session", "2026-06-08T12:00:00.000Z"),
  ]);
  let rejecting = true;
  const acceptedBatches: AgentSessionSyncTransportPayload[] = [];
  const service = makeService(source, async (batch) => {
    if (rejecting) {
      return {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.RateLimited,
      };
    }
    acceptedBatches.push(batch);
    return { accepted: true };
  });

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    advance(SESSION_LANE_STALL_CEILING_MS);
    service.refresh();
    await flushAgentSessionSync();
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "the session is dead-lettered once its stall clock passes the ceiling"
    );
    assert.equal(
      acceptedBatches.length,
      0,
      "no batch was ever accepted — the session is stranded"
    );

    rejecting = false;
    advance(RATE_LIMIT_BACKOFF_MS + 1);
    service.refresh();
    await flushAgentSessionSync();
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "the dead-letter is retained until its retry-after deadline"
    );
    assert.equal(acceptedBatches.length, 0);

    advance(DEAD_LETTER_RETRY_BASE_MS + 1);
    service.refresh();
    await flushAgentSessionSync();
  });
  service.stop();

  assert.equal(
    acceptedBatches.length,
    1,
    "the recovered session was re-enqueued and accepted by the cloud"
  );
  assert.deepEqual(
    acceptedBatches[0].sessions.map((session) => session.externalSessionId),
    ["stranded-session"]
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "recovery clears the dead-letter set once the session is accepted"
  );
});

test("FEA-3795: deadLetterRetryDelayMs is a capped, monotonically-growing progressive backoff schedule", () => {
  assert.equal(
    deadLetterRetryDelayMs(1),
    DEAD_LETTER_RETRY_BASE_MS,
    "the first dead-letter uses the short base window (fast transient recovery)"
  );
  assert.equal(
    deadLetterRetryDelayMs(2),
    DEAD_LETTER_RETRY_BASE_MS * 2,
    "the second dead-letter of the same id doubles the window"
  );
  assert.equal(
    deadLetterRetryDelayMs(3),
    DEAD_LETTER_RETRY_BASE_MS * 4,
    "each subsequent dead-letter keeps doubling"
  );

  let reachedCap = false;
  let previous = 0;
  for (let count = 1; count <= 40; count += 1) {
    const delay = deadLetterRetryDelayMs(count);
    assert.ok(
      delay <= DEAD_LETTER_RETRY_MAX_MS,
      `attempt ${count} never exceeds the 24h cap`
    );
    if (delay === DEAD_LETTER_RETRY_MAX_MS) {
      reachedCap = true;
    } else {
      assert.ok(
        delay > previous,
        `attempt ${count} strictly grows over attempt ${count - 1} until the cap`
      );
    }
    assert.ok(delay >= previous, `attempt ${count} never regresses`);
    previous = delay;
  }
  assert.ok(reachedCap, "the schedule eventually reaches the 24h cap");
  assert.equal(
    deadLetterRetryDelayMs(1000),
    DEAD_LETTER_RETRY_MAX_MS,
    "a huge in-memory count stays clamped at the cap (no overflow to Infinity)"
  );
  assert.equal(deadLetterRetryDelayMs(0), DEAD_LETTER_RETRY_BASE_MS);
  assert.equal(deadLetterRetryDelayMs(-5), DEAD_LETTER_RETRY_BASE_MS);
});

test("FEA-3795: a persistently-failing dead-letter escalates its retry window across recoveries (holding the escalation in-memory across in-process recovery)", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("flapping-session", "2026-06-08T12:00:00.000Z"),
  ]);
  let rejecting = true;
  const acceptedBatches: AgentSessionSyncTransportPayload[] = [];
  const service = makeService(source, async (batch) => {
    if (rejecting) {
      return {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.RateLimited,
      };
    }
    acceptedBatches.push(batch);
    return { accepted: true };
  });

  const driveToDeadLetter = async (advance: (ms: number) => void) => {
    advance(SESSION_LANE_STALL_CEILING_MS);
    service.refresh();
    await flushAgentSessionSync();
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "the session is dead-lettered once its environmental stall clock expires"
    );
  };

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();

    await driveToDeadLetter(advance);

    advance(DEAD_LETTER_RETRY_BASE_MS - 1000);
    service.refresh();
    await flushAgentSessionSync();
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "the first dead-letter is held for the short base window"
    );

    advance(2000);
    service.refresh();
    await flushAgentSessionSync();
    await driveToDeadLetter(advance);

    advance(DEAD_LETTER_RETRY_BASE_MS + 1000);
    service.refresh();
    await flushAgentSessionSync();
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "the escalated window is longer than the base — still held past the base horizon"
    );

    rejecting = false;
    advance(DEAD_LETTER_RETRY_BASE_MS * 2);
    service.refresh();
    await flushAgentSessionSync();
  });
  service.stop();

  assert.equal(
    acceptedBatches.length,
    1,
    "the flapping session eventually reached the cloud once the relay recovered"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "a verified ack clears the dead-letter and its escalation counter"
  );
});

test("FEA-3363/FEA-3366: a validation_failed (deterministic) dead-letter is NOT recovered by the retry-after clock", async () => {
  let sendCount = 0;
  const source = new FakeSyncSource([
    makeSyncedSession("invalid-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const service = makeService(source, async () => {
    sendCount += 1;
    return {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
    };
  });

  const spendValidationBudget = async (advance: (ms: number) => void) => {
    for (let i = 1; i < MAX_CONSECUTIVE_VALIDATION_FAILED; i += 1) {
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
    }
  };

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    await spendValidationBudget(advance);
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "validation_failed dead-letters once its retry budget is spent"
    );

    service.refresh();
    await flushAgentSessionSync();
    await spendValidationBudget(advance);
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "the revisited session re-dead-letters after re-spending its budget"
    );
    const sendsAfterIdleRevisit = sendCount;

    advance(DEAD_LETTER_RETRY_MAX_MS * 3 + 1);
    service.refresh();
    await flushAgentSessionSync();
    service.refresh();
    await flushAgentSessionSync();

    assert.equal(
      sendCount,
      sendsAfterIdleRevisit,
      "the retry-after clock never re-sends a deterministic dead-letter"
    );
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "the validation_failed session stays dead-lettered between idle cycles"
    );
  });
  service.stop();
});

test("FEA-1995: repeated ingestion_failed acks escalate to a dead_letter outcome", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("ingestion-failed-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    }),
    { sync }
  );

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    advance(SESSION_LANE_STALL_RETRY_MS + 1);
    service.refresh();
    await flushAgentSessionSync();
    advance(SESSION_LANE_STALL_CEILING_MS + 1);
    service.refresh();
    await flushAgentSessionSync();
  });
  service.stop();

  assert.equal(sync.length, 3);
  assert.deepEqual(
    sync.map((event) => event.outcome),
    [
      DesktopSyncBatchOutcome.Failure,
      DesktopSyncBatchOutcome.Failure,
      DesktopSyncBatchOutcome.DeadLetter,
    ]
  );
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-1995: a thrown transport error emits a failure outcome", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("session-1", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => {
      throw new Error("socket dropped mid-send");
    },
    { sync }
  );

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(sync.length, 1);
  assert.equal(sync[0].outcome, DesktopSyncBatchOutcome.Failure);
  assert.ok(
    typeof sync[0].payloadBytes === "number" && sync[0].payloadBytes > 0,
    "a thrown-transport failure still reports the attempted payload size"
  );
  assert.ok(
    typeof sync[0].latencyMs === "number" && sync[0].latencyMs >= 0,
    "a thrown-transport failure reports a measured latency"
  );
  assert.equal(sync[0].reason, "transport_error");
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-3426: an unhydratable (locally-deleted) session emits a dead_letter with reason unhydratable", async () => {
  const source = new ResettingSyncSource([
    makeSyncedSession("ghost", "2026-06-08T12:00:00.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => ({ accepted: true }),
    { sync }
  );
  source.onLoad = () => {
    source.deleteSession("ghost");
  };

  service.start();
  await flushAgentSessionSync();
  service.stop();

  const deadLetters = sync.filter(
    (event) => event.outcome === DesktopSyncBatchOutcome.DeadLetter
  );
  assert.equal(
    deadLetters.length,
    1,
    "one dead_letter is emitted for the drop"
  );
  assert.equal(deadLetters[0].reason, "unhydratable");
  assert.equal(
    deadLetters[0].latencyMs,
    undefined,
    "nothing was sent → no latency"
  );
  assert.equal(
    deadLetters[0].payloadBytes,
    0,
    "no batch was ever built → zero payload bytes"
  );
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("FEA-3426: multiple singleton unhydratable drops emit one dead_letter per operation", async () => {
  const source = new ResettingSyncSource([
    makeSyncedSession("ghost-a", "2026-06-08T12:00:00.000Z"),
    makeSyncedSession("ghost-b", "2026-06-08T12:00:01.000Z"),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  const service = makeServiceCapturingSyncTelemetry(
    source,
    async () => ({ accepted: true }),
    { sync }
  );
  source.onLoad = () => {
    source.deleteSession("ghost-a");
    source.deleteSession("ghost-b");
  };

  service.start();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  const deadLetters = sync.filter(
    (event) => event.outcome === DesktopSyncBatchOutcome.DeadLetter
  );
  assert.ok(
    deadLetters.length >= 2,
    "both singleton drop operations emit dead_letter telemetry"
  );
  for (const deadLetter of deadLetters) {
    assert.equal(deadLetter.reason, "unhydratable");
  }
  assert.deepEqual(leakedSyncTelemetryKeys(sync), []);
});

test("agent-session sync compacts bulky metadata before chunking", () => {
  const prepared = prepareAgentSessionPayload(
    makeMetadataHeavyChunkCandidate("metadata-heavy"),
    maxSessionPayloadBytesForBatch(SESSION_PAYLOAD_BYTE_CAP)
  );

  assert.notEqual(prepared.kind, "dead-letter");
  if (prepared.kind !== "chunked") {
    assert.ok(prepared.payloadBytes <= SESSION_PAYLOAD_BYTE_CAP);
    return;
  }
  assert.ok(
    prepared.chunkCount < 20,
    `expected compacted metadata to avoid hundreds of chunks, got ${prepared.chunkCount}`
  );
  const chunks = [prepared.firstChunk, ...prepared.remainingChunks];
  const contentCap = maxSessionPayloadBytesForBatch(SESSION_PAYLOAD_BYTE_CAP);
  assert.ok(chunks.every((c) => estimateSessionPayloadBytes(c) <= contentCap));
});

test("agent-session sync dead-letters a single event that cannot fit in a valid chunk", () => {
  const prepared = prepareAgentSessionPayload(
    makeUnchunkableOversizedSession(
      "single-huge-event",
      "2026-06-08T12:00:00.000Z"
    ),
    maxSessionPayloadBytesForBatch(SESSION_PAYLOAD_BYTE_CAP)
  );

  assert.equal(prepared.kind, "dead-letter");
});

test("FEA-3366: validation_failed retries with backoff but never permanently stalls the queue", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("invalid-session", "2026-06-08T12:00:00.000Z"),
  ]);
  let attempts = 0;
  const service = makeService(source, async () => {
    attempts += 1;
    return {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
    };
  });

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    assert.equal(attempts, 1, "no same-tick retry of a validation_failed row");
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      0,
      "the row is deferred for retry, not dead-lettered, on the first failure"
    );

    for (let i = 1; i < MAX_CONSECUTIVE_VALIDATION_FAILED; i += 1) {
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
    }

    assert.equal(
      attempts,
      MAX_CONSECUTIVE_VALIDATION_FAILED,
      "the retry budget is bounded — one attempt per backoff window, then dead-letter"
    );
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "the exhausted validation_failed row is dead-lettered (set aside), not looped"
    );
  });
  service.stop();
});

for (const environmentalReason of [
  DesktopAgentSessionsAckReason.AckTimeout,
  DesktopAgentSessionsAckReason.RateLimited,
] as const) {
  test(`ISS-8605: sustained ${environmentalReason} defers past every retired cap, then terminates on the 24h wall clock`, async () => {
    const source = new FakeSyncSource([
      makeSyncedSession(
        `${environmentalReason}-session`,
        "2026-06-08T12:00:00.000Z"
      ),
    ]);
    let attempts = 0;
    const service = makeService(source, async () => {
      attempts += 1;
      return { accepted: false, reason: environmentalReason };
    });

    try {
      await runWithMockedNow(async ({ advance }) => {
        service.start();
        await flushAgentSessionSync();

        const roundsInsideCeiling = 10;
        for (let i = 1; i < roundsInsideCeiling; i += 1) {
          advance(PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS);
          service.refresh();
          await flushAgentSessionSync();
        }
        assert.equal(
          attempts,
          roundsInsideCeiling,
          "each elapsed window produced exactly one more attempt — the row is deferring, not hot-retrying"
        );
        assert.equal(
          service.getSyncProgress().deadLetteredSessions,
          0,
          "and nothing is abandoned inside the ceiling (invariant 4)"
        );

        advance(SESSION_LANE_STALL_CEILING_MS);
        service.refresh();
        await flushAgentSessionSync();
        assert.equal(
          attempts,
          roundsInsideCeiling + 1,
          "the row was retried once more after the ceiling elapsed"
        );
        assert.equal(
          service.getSyncProgress().deadLetteredSessions,
          1,
          "and THAT attempt reaches the terminal path — the bound moved from a counter to a clock, it did not disappear (invariant 5)"
        );
      });
    } finally {
      service.stop();
    }
  });
}

test("agent-session sync dead-letters repeated ingestion failures", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("ingestion-failed-session", "2026-06-08T12:00:00.000Z"),
  ]);
  let attempts = 0;
  const service = makeService(source, async () => {
    attempts += 1;
    return {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    };
  });

  try {
    await runWithMockedNow(async ({ advance }) => {
      service.start();
      await flushAgentSessionSync();
      advance(SESSION_LANE_STALL_CEILING_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
      advance(DEAD_LETTER_RETRY_BASE_MS / 2);
      service.refresh();
      await flushAgentSessionSync();
    });
  } finally {
    service.stop();
  }

  assert.equal(attempts, 2);
});

test("agent-session sync lets healthy siblings pass a rate-limited queue head", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("stuck-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const accepted: string[] = [];
  const service = makeService(source, async (batch) => {
    const ids = batch.sessions.map((session) => session.externalSessionId);
    if (ids.includes("stuck-session")) {
      return {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.RateLimited,
      };
    }
    accepted.push(...ids);
    return { accepted: true };
  });

  service.start();
  await flushAgentSessionSync();
  source.upsert(
    makeSyncedSession("healthy-session", "2026-06-08T12:05:00.000Z")
  );
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(accepted, ["healthy-session"]);
});

test("agent-session sync picks up new sessions added at the current top timestamp", async () => {
  const topTimestamp = "2026-06-08T12:00:00.000Z";
  const source = new FakeSyncSource([
    makeSyncedSession("existing-a", topTimestamp),
    makeSyncedSession("existing-b", topTimestamp),
  ]);
  const sent: string[][] = [];
  const service = makeService(source, async (batch) => {
    sent.push(batch.sessions.map((session) => session.externalSessionId));
    return { accepted: true };
  });

  service.start();
  for (let i = 0; i < 2; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
  source.upsert(makeSyncedSession("new-at-top", topTimestamp));
  service.refresh();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(sent, [["existing-b", "existing-a"], ["new-at-top"]]);
});

test("agent-session sync can defer historical backfill while keeping incremental sync live", async () => {
  const topTimestamp = "2026-06-08T12:00:00.000Z";
  const source = new FakeSyncSource([
    makeSyncedSession("existing-a", topTimestamp),
    makeSyncedSession("existing-b", topTimestamp),
  ]);
  const sent: string[][] = [];
  const service = makeService(source, async (batch) => {
    sent.push(batch.sessions.map((session) => session.externalSessionId));
    return { accepted: true };
  });

  service.start({ historicalBackfill: false });
  await flushAgentSessionSync();
  assert.deepEqual(sent, []);
  assert.equal(source.listAllCursorCallCount, 0);
  assert.equal(source.listTopCursorCallCount, 1);

  source.upsert(makeSyncedSession("new-at-top", topTimestamp));
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(sent, [["new-at-top"]]);
});

test("agent-session sync does not persist a cursor while historical backfill is deferred", async () => {
  const topTimestamp = "2026-06-08T12:00:00.000Z";
  const source = new FakeSyncSource([
    makeSyncedSession("existing-a", "2026-06-08T11:59:00.000Z"),
    makeSyncedSession("existing-b", topTimestamp),
  ]);
  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(batch.sessions.map((session) => session.externalSessionId));
      return { accepted: true };
    },
    "target-a"
  );

  service.start({ historicalBackfill: false });
  await flushAgentSessionSync();
  source.upsert(makeSyncedSession("new-after-top", "2026-06-08T12:01:00.000Z"));
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(sent, [["new-after-top"]]);
  assert.equal(
    source.advanceCalls.length,
    0,
    "deferred historical mode must not persist a cursor that skips older local sessions"
  );
});

test("agent-session sync waits for the background scheduler before reading source data", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("scheduled-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  let releaseScheduler: () => void = () => undefined;
  const schedulerReleased = new Promise<void>((resolve) => {
    releaseScheduler = resolve;
  });
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    waitForBackgroundSlot: () => schedulerReleased,
    sendBatch: async (batch) => {
      sent.push(batch);
      return { accepted: true };
    },
  });

  service.start();
  await flushAgentSessionSync();
  assert.equal(source.listAllCursorCallCount, 0);
  assert.equal(sent.length, 0);

  releaseScheduler();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(source.listAllCursorCallCount, 1);
  assert.deepEqual(
    sent[0].sessions.map((session) => session.externalSessionId),
    ["scheduled-session"]
  );
});

test("agent-session sync delegates payload shaping to the configured preparer", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("worker-prepared", "2026-06-08T12:00:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  let prepareCallCount = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    preparePayloads: async (sessions) => {
      prepareCallCount += 1;
      return sessions.map((session) => ({
        kind: "session",
        session: { ...session, name: "prepared off main" },
        payloadBytes: Buffer.byteLength(JSON.stringify(session)),
      }));
    },
    sendBatch: async (batch) => {
      sent.push(batch);
      return { accepted: true };
    },
  });

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(prepareCallCount, 1);
  assert.equal(sent[0].sessions[0].name, "prepared off main");
});

test("agent-session sync pauses after feature_disabled until relay reconnects", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("feature-disabled-session", "2026-06-08T12:00:00.000Z"),
  ]);
  let relayReady = true;
  let attempts = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => relayReady,
    getSource: () => source,
    sendBatch: async () => {
      attempts += 1;
      return attempts === 1
        ? {
            accepted: false,
            reason: DesktopAgentSessionsAckReason.FeatureDisabled,
          }
        : { accepted: true };
    },
  });

  service.start();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  assert.equal(attempts, 1);

  relayReady = false;
  service.refresh();
  await flushAgentSessionSync();
  relayReady = true;
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(attempts, 2);
});

test("agent-session sync is suppressed when the consent tier disallows cloud sync", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("consent-blocked", "2026-06-08T12:00:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    isCloudSyncTierAllowed: () => false,
    getSource: () => source,
    sendBatch: async (batch) => {
      sent.push(batch);
      return { accepted: true };
    },
  });

  service.start();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(
    sent.length,
    0,
    "no session-metadata batch may leave the machine when the tier disallows sync"
  );
});

test("agent-session sync proceeds when the consent tier allows cloud sync", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("consent-allowed", "2026-06-08T12:00:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    isCloudSyncTierAllowed: () => true,
    getSource: () => source,
    sendBatch: async (batch) => {
      sent.push(batch);
      return { accepted: true };
    },
  });

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(sent.length, 1);
  assert.deepEqual(
    sent[0].sessions.map((session) => session.externalSessionId),
    ["consent-allowed"]
  );
});

test("agent-session sync resumes from a persisted cursor and skips full backfill", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("old", "2026-06-08T12:00:00.000Z"),
    makeSyncedSession("top", "2026-06-08T12:05:00.000Z"),
  ]);
  const key = buildAgentSessionSyncSourceKey("target-a");
  source.seedSyncState(key, {
    observedTopUpdatedAt: "2026-06-08T12:05:00.000Z",
    observedIdsAtTopUpdatedAt: ["top"],
  });
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(batch);
      return { accepted: true };
    },
    "target-a"
  );

  service.start();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(
    sent.length,
    0,
    "a fully-synced persisted cursor must not re-upload history on cold start"
  );
});

test("agent-session sync full-backfills a fresh source then persists the caught-up cursor", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("a", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("b", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("c", "2026-06-08T12:03:00.000Z"),
  ]);
  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(batch.sessions.map((session) => session.externalSessionId));
      return { accepted: true };
    },
    "target-a"
  );

  service.start();
  await settleSelfContinuedDrain(service);
  service.stop();

  assert.deepEqual(sent, [["c", "b", "a"]]);
  assert.equal(source.advanceCalls.length, 2);
  assert.equal(
    source.advanceCalls[0].state.observedTopUpdatedAt,
    "2026-06-08T12:03:00.000Z",
    "the initial post-seed persist carries the corpus-top watermark"
  );
  assert.deepEqual(source.advanceCalls[0].state.observedIdsAtTopUpdatedAt, [
    "c",
  ]);
  assert.equal(
    source.advanceCalls.at(-1)?.state.observedTopUpdatedAt,
    "2026-06-08T12:03:00.000Z",
    "the caught-up persist carries the same corpus-top watermark"
  );
});

test("FEA-3781: a formula-reset cursor re-walks the whole corpus through the real send path, once", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("historic-1", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("historic-2", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("historic-3", "2026-06-08T12:03:00.000Z"),
  ]);
  source.seedSyncState(buildAgentSessionSyncSourceKey("target-formula"), {
    observedTopUpdatedAt: null,
    observedIdsAtTopUpdatedAt: [],
  });
  const sent: string[] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(...batch.sessions.map((session) => session.externalSessionId));
      return { accepted: true };
    },
    "target-formula"
  );

  service.start();
  await settleSelfContinuedDrain(service);
  service.stop();

  assert.deepEqual(
    [...sent].sort(),
    ["historic-1", "historic-2", "historic-3"],
    "a cleared watermark re-sends the entire historical corpus"
  );
  assert.equal(
    source.advanceCalls.at(-1)?.state.observedTopUpdatedAt,
    "2026-06-08T12:03:00.000Z"
  );

  const afterRestart: string[] = [];
  const restarted = makeServiceWithIdentity(
    source,
    async (batch) => {
      afterRestart.push(
        ...batch.sessions.map((session) => session.externalSessionId)
      );
      return { accepted: true };
    },
    "target-formula"
  );
  restarted.start();
  await flushAgentSessionSync();
  restarted.stop();

  assert.deepEqual(afterRestart, [], "the next start must not re-walk");
});

test("FEA-3473 restart-reset fix: persists the backfill cursor after the initial walk seeds the outbox, before the queue drains", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("a", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("b", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("c", "2026-06-08T12:03:00.000Z"),
  ]);
  const service = makeServiceWithIdentity(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.RateLimited,
    }),
    "target-a"
  );

  service.start();
  await flushAgentSessionSync();

  const progress = service.getSyncProgress();
  service.stop();

  assert.ok(
    source.advanceCalls.length >= 1,
    "the cursor must persist right after the initial seed, without being caught up"
  );
  assert.equal(
    source.advanceCalls[0].state.observedTopUpdatedAt,
    "2026-06-08T12:03:00.000Z",
    "the persisted watermark is the corpus top established by the initial walk"
  );
  assert.ok(
    progress.pendingBackfillSessions > 0,
    "the backfill queue is still non-empty — the persist was NOT the caught-up path"
  );
});

test("FEA-3473 restart-reset fix: a cold restart with a persisted cursor resumes from the pending outbox and does NOT re-walk the full corpus", async () => {
  const TARGET = "target-resume";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("synced-1", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("synced-2", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("pending-1", "2026-06-08T12:03:00.000Z"),
    makeSyncedSession("top", "2026-06-08T12:04:00.000Z"),
  ]);
  source.seedSyncState(key, {
    observedTopUpdatedAt: "2026-06-08T12:04:00.000Z",
    observedIdsAtTopUpdatedAt: ["top"],
  });
  source.seedOutbox(key, "pending-1");

  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(batch.sessions.map((s) => s.externalSessionId));
      return { accepted: true };
    },
    TARGET
  );

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(
    source.listAllCursorCallCount,
    0,
    "a persisted cursor must skip the full-corpus re-walk (no resurrection)"
  );
  const uploaded = new Set(sent.flat());
  assert.deepEqual(
    [...uploaded].sort(),
    ["pending-1"],
    "only the un-acked outbox subset is re-uploaded; already-synced sessions are not resurrected"
  );
});

test("PRD-536 E1: the incremental session lane reads with a (ts,id) keyset and never re-emits the seen top-timestamp cluster", async () => {
  const TARGET = "target-keyset-session";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const topTs = "2026-06-08T12:04:00.000Z";
  const source = new FakeSyncSource([
    makeSyncedSession("older", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("top-a", topTs),
    makeSyncedSession("top-b", topTs),
    makeSyncedSession("top-c", topTs),
  ]);
  source.seedSyncState(key, {
    observedTopUpdatedAt: topTs,
    observedIdsAtTopUpdatedAt: ["top-a", "top-b", "top-c"],
  });

  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(batch.sessions.map((s) => s.externalSessionId));
      return { accepted: true };
    },
    TARGET
  );

  service.start();
  await flushAgentSessionSync();

  const firstIncrementalCall = source.listUpdatedCursorCalls.at(-1);
  assert.deepEqual(
    firstIncrementalCall,
    { sinceUpdatedAt: topTs, observedTopIds: ["top-a", "top-b", "top-c"] },
    "the incremental read must exclude the exact observed-id set at the top timestamp"
  );
  assert.deepEqual(
    sent,
    [],
    "an already-synced top-timestamp cluster must not be re-emitted across ticks"
  );

  source.upsert(makeSyncedSession("new-hi", "2026-06-08T12:05:00.000Z"));
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(
    sent,
    [["new-hi"]],
    "a changed row stamped at a fresh monotonic updated_at is still selected by the keyset"
  );
  assert.equal(
    source.persistedSyncState(key)?.observedTopUpdatedAt,
    "2026-06-08T12:05:00.000Z",
    "the durable keyset cursor advances its (ts) component past the new top row"
  );
  assert.deepEqual(
    source.persistedSyncState(key)?.observedIdsAtTopUpdatedAt,
    ["new-hi"],
    "the durable keyset cursor carries the new top row's id (the (id) component)"
  );
});

test("PRD-536 E1 (data-loss regression): a NEW sibling at the top updated_at with a LOWER-sorting id than an already-seen id IS selected, while already-seen ids are NOT re-emitted", async () => {
  const TARGET = "target-lower-id-sibling";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const topTs = "2026-06-08T12:04:00.000Z";
  const source = new FakeSyncSource([
    makeSyncedSession("older", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("session-h", topTs),
    makeSyncedSession("session-m", topTs),
  ]);
  source.seedSyncState(key, {
    observedTopUpdatedAt: topTs,
    observedIdsAtTopUpdatedAt: ["session-h", "session-m"],
  });

  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(batch.sessions.map((s) => s.externalSessionId));
      return { accepted: true };
    },
    TARGET
  );

  service.start();
  await flushAgentSessionSync();

  assert.deepEqual(
    sent,
    [],
    "an already-synced top-timestamp cluster must not be re-emitted"
  );

  source.upsert(makeSyncedSession("session-a", topTs));
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(
    sent,
    [["session-a"]],
    "a new lower-id sibling at the top updated_at must be selected, not skipped (data loss)"
  );
  const lastCall = source.listUpdatedCursorCalls.at(-1);
  assert.deepEqual(
    lastCall,
    { sinceUpdatedAt: topTs, observedTopIds: ["session-h", "session-m"] },
    "the incremental read excludes the exact observed-id set (not an id > maxId boundary)"
  );
  assert.deepEqual(
    source.persistedSyncState(key)?.observedIdsAtTopUpdatedAt?.slice().sort(),
    ["session-a", "session-h", "session-m"],
    "the durable observed-id set folds in the newly-selected lower-id sibling"
  );
});

test("FEA-3659: FakeSyncSource.recordOutboxRetry does not resurrect a dead_lettered row (real-source parity)", () => {
  const source = new FakeSyncSource([]);
  const key = buildAgentSessionSyncSourceKey("target-no-resurrect");
  source.markOutboxDeadLettered(key, "dead-id", "ingestion_failed", 5);

  source.recordOutboxRetry(
    key,
    "dead-id",
    6,
    new Date().toISOString(),
    "ingestion_failed",
    null
  );

  const row = [...source.outbox.values()].find(
    (r) => r.sourceKey === key && r.id === "dead-id"
  );
  assert.equal(
    row?.status,
    "dead_lettered",
    "recordOutboxRetry must leave a dead_lettered row dead_lettered (status untouched, like the real source)"
  );
  source.recordOutboxRetry(
    key,
    "fresh-id",
    1,
    new Date().toISOString(),
    "ingestion_failed",
    null
  );
  const freshRow = [...source.outbox.values()].find(
    (r) => r.sourceKey === key && r.id === "fresh-id"
  );
  assert.equal(
    freshRow?.status,
    "pending",
    "recordOutboxRetry on an absent row creates it pending (create branch)"
  );
});

test("FEA-3473 restart-reset fix: a crash mid-seed leaves no cursor so the safe full re-walk still runs", async () => {
  class SeedFailingSyncSource extends FakeSyncSource {
    override enqueueOutboxEntries(): void {
      throw new Error("simulated crash mid-seed");
    }
  }
  const source = new SeedFailingSyncSource([
    makeSyncedSession("a", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("b", "2026-06-08T12:02:00.000Z"),
  ]);
  const service = makeServiceWithIdentity(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.RateLimited,
    }),
    "target-crash"
  );

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(
    source.advanceCalls.length,
    0,
    "a crash mid-seed must leave the cursor unpersisted (seed-then-persist ordering)"
  );
});

test("FEA-3473 AC-1: a kill with a PARTIALLY-written outbox still uploads the sessions missing from it", async () => {
  const TARGET = "target-ac1-partial";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("newest", "2026-06-08T12:06:00.000Z"),
    makeSyncedSession("orphan", "2026-06-08T12:01:00.000Z"),
  ]);
  source.seedOutbox(key, "newest");

  const restartSent: string[][] = [];
  const restarted = makeServiceWithIdentity(
    source,
    async (batch) => {
      restartSent.push(batch.sessions.map((s) => s.externalSessionId));
      return { accepted: true };
    },
    TARGET
  );
  restarted.start();
  for (let i = 0; i < 4; i++) {
    await flushAgentSessionSync();
    restarted.refresh();
  }
  restarted.stop();

  const uploaded = new Set(restartSent.flat());
  assert.ok(
    uploaded.has("orphan"),
    "the older session missing from the partial outbox must NOT be stranded"
  );
  assert.ok(
    uploaded.has("newest"),
    "the un-acked session recorded in the outbox is re-uploaded too"
  );
});

test("FEA-3473 AC-2: a session locally deleted after enqueue never blocks cursor persistence", async () => {
  const TARGET = "target-ac2";
  const key = buildAgentSessionSyncSourceKey(TARGET);

  const resettingSource = new ResettingSyncSource([
    makeSyncedSession("ghost", "2026-06-08T12:01:00.000Z"),
  ]);
  const sent2: string[][] = [];
  const svc = makeServiceWithIdentity(
    resettingSource,
    async (batch) => {
      sent2.push(batch.sessions.map((s) => s.externalSessionId));
      return { accepted: true };
    },
    TARGET
  );
  resettingSource.onLoad = () => {
    resettingSource.deleteSession("ghost");
  };
  svc.start();
  await flushAgentSessionSync();
  svc.stop();

  assert.deepEqual(sent2, [], "the deleted straggler is never uploaded");
  const ghostOutbox = [...resettingSource.outbox.values()].find(
    (row) => row.sourceKey === key && row.id === "ghost"
  );
  assert.equal(
    ghostOutbox?.status,
    "dead_lettered",
    "the locally-deleted straggler is marked dead_lettered in the outbox"
  );
  assert.equal(
    ghostOutbox?.reason,
    "unhydratable",
    "the recorded reason is `unhydratable`"
  );
  assert.ok(
    resettingSource.advanceCalls.length > 0,
    "a single stuck item must not block cursor persistence"
  );
  const lastState = resettingSource.advanceCalls.at(-1)?.state;
  assert.ok(
    lastState?.deadLetteredIds.includes("ghost"),
    "the persisted cursor records the dead-lettered ghost id"
  );
});

test("FEA-3473 G6: the persisted tied-top id set is bounded by MAX_OBSERVED_TOP_IDS", async () => {
  const TARGET = "target-g6";
  const top = "2026-06-08T12:00:00.000Z";
  const count = 6;
  const sessions = Array.from({ length: count }, (_, i) =>
    makeSyncedSession(`c${String(i).padStart(2, "0")}`, top)
  );
  const source = new FakeSyncSource(sessions);
  const service = makeServiceWithIdentity(
    source,
    async () => ({ accepted: true }),
    TARGET
  );

  service.start();
  for (let i = 0; i < 10 && source.advanceCalls.length === 0; i++) {
    await flushAgentSessionSync();
    service.refresh();
  }
  service.stop();

  assert.ok(
    source.advanceCalls.length > 0,
    "the lane persists a cursor once the tied-top backfill drains"
  );
  const persisted = source.advanceCalls.at(-1)?.state;
  assert.equal(
    persisted?.observedTopUpdatedAt,
    top,
    "the watermark is the shared top timestamp"
  );
  assert.deepEqual(
    [...(persisted?.observedIdsAtTopUpdatedAt ?? [])].sort(),
    sessions.map((s) => s.externalSessionId).sort(),
    "under the cap, every tied-top sibling is preserved in the persisted set"
  );
  assert.ok(
    (persisted?.observedIdsAtTopUpdatedAt.length ?? 0) <= MAX_OBSERVED_TOP_IDS,
    "the persisted tied-top set is always bounded by MAX_OBSERVED_TOP_IDS"
  );
});

test("agent-session sync resumes a persisted top timestamp and picks up new same-timestamp rows", async () => {
  const top = "2026-06-08T12:00:00.000Z";
  const source = new FakeSyncSource([
    makeSyncedSession("a", top),
    makeSyncedSession("b", top),
  ]);
  const key = buildAgentSessionSyncSourceKey("target-a");
  source.seedSyncState(key, {
    observedTopUpdatedAt: top,
    observedIdsAtTopUpdatedAt: ["a", "b"],
  });
  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(batch.sessions.map((session) => session.externalSessionId));
      return { accepted: true };
    },
    "target-a"
  );

  service.start();
  await flushAgentSessionSync();
  source.upsert(makeSyncedSession("c", top));
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(
    sent,
    [["c"]],
    "already-accepted same-timestamp ids stay skipped; only the new one uploads"
  );
});

test("agent-session sync does not reuse another principal's persisted cursor", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("a", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("b", "2026-06-08T12:02:00.000Z"),
  ]);
  const keyA = buildAgentSessionSyncSourceKey("target-a");
  source.seedSyncState(keyA, {
    observedTopUpdatedAt: "2026-06-08T12:02:00.000Z",
    observedIdsAtTopUpdatedAt: ["b"],
  });
  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(batch.sessions.map((session) => session.externalSessionId));
      return { accepted: true };
    },
    "target-b"
  );

  service.start();
  await settleSelfContinuedDrain(service);
  service.stop();

  assert.deepEqual(
    sent,
    [["b", "a"]],
    "a different compute target must perform a full backfill"
  );
});

test("agent-session sync persists the cursor only once both queues drain", async () => {
  const expectedBatchCount = 14;
  const corpusSize = BACKFILL_SESSION_BATCH_SIZE * expectedBatchCount;
  const sessions = Array.from({ length: corpusSize }, (_, index) =>
    makeSyncedSession(
      `s${index + 1}`,
      new Date(Date.UTC(2026, 5, 8, 12, 0, index)).toISOString()
    )
  );
  const topUpdatedAt = new Date(
    Date.UTC(2026, 5, 8, 12, 0, corpusSize - 1)
  ).toISOString();
  const source = new FakeSyncSource(sessions);
  const persistsAtSend: number[] = [];
  const service = makeServiceWithIdentity(
    source,
    async () => {
      persistsAtSend.push(source.advanceCalls.length);
      return { accepted: true };
    },
    "target-a"
  );

  service.start();
  await settleSelfContinuedDrain(service);
  service.stop();

  assert.equal(
    persistsAtSend.length,
    expectedBatchCount,
    `the corpus takes ${expectedBatchCount} batches of ${BACKFILL_SESSION_BATCH_SIZE}`
  );
  assert.deepEqual(
    persistsAtSend.slice(1),
    Array.from({ length: expectedBatchCount - 1 }, () => 1),
    "the post-seed cursor persists once; the caught-up persist must not fire while rows remain queued"
  );
  assert.equal(source.advanceCalls.length, 2);
  assert.equal(
    source.advanceCalls.at(-1)?.state.observedTopUpdatedAt,
    topUpdatedAt
  );
});

test("agent-session sync persists the cursor once dead-lettered, recording the dead id", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("lost", "2026-06-08T12:00:00.000Z"),
  ]);
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      const ids = batch.sessions.map((session) => session.externalSessionId);
      return ids.includes("lost")
        ? { accepted: false, reason: DesktopAgentSessionsAckReason.AckTimeout }
        : { accepted: true };
    },
    "target-a"
  );

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    advance(SESSION_LANE_STALL_CEILING_MS);
    service.refresh();
    await flushAgentSessionSync();
    source.upsert(makeSyncedSession("ok", "2026-06-08T12:05:00.000Z"));
    advance(RATE_LIMIT_BACKOFF_MS + 1);
    service.refresh();
    await flushAgentSessionSync();
  });
  service.stop();

  assert.ok(
    source.advanceCalls.length >= 1,
    "the watermark must now advance even while a row is dead-lettered"
  );
  const lastState = source.advanceCalls.at(-1)?.state;
  assert.deepEqual(
    lastState?.deadLetteredIds,
    ["lost"],
    "the persisted cursor must record the dead-lettered id it advanced past"
  );
});

test("agent-session sync persists a validation_failed id as a recorded dead-letter", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("bad", "2026-06-08T12:00:00.000Z"),
  ]);
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      const ids = batch.sessions.map((session) => session.externalSessionId);
      return ids.includes("bad")
        ? {
            accepted: false,
            reason: DesktopAgentSessionsAckReason.ValidationFailed,
          }
        : { accepted: true };
    },
    "target-a"
  );

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    for (let i = 1; i < MAX_CONSECUTIVE_VALIDATION_FAILED; i += 1) {
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
    }
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "the validation_failed row is dead-lettered after its retry budget"
    );
    source.upsert(makeSyncedSession("ok", "2026-06-08T12:05:00.000Z"));
    service.refresh();
    await flushAgentSessionSync();
  });
  service.stop();

  assert.ok(
    source.advanceCalls.length >= 1,
    "the watermark must advance, recording the validation_failed id"
  );
  const lastState = source.advanceCalls.at(-1)?.state;
  assert.deepEqual(
    lastState?.deadLetteredIds,
    ["bad"],
    "the validation_failed id must be recorded as a dead-letter, not an accepted id"
  );
  assert.ok(
    !lastState?.observedIdsAtTopUpdatedAt.includes("bad"),
    "the validation_failed id must never be recorded as an accepted top id"
  );
});

test("agent-session sync persists the cursor when a locally-oversized session is the only remaining row", async () => {
  const source = new FakeSyncSource([
    makeUnchunkableOversizedSession("oversized", "2026-06-08T12:00:00.000Z"),
  ]);
  const service = makeServiceWithIdentity(
    source,
    async () => ({ accepted: true }),
    "target-a"
  );

  service.start();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();

  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    1,
    "the locally-oversized session is dead-lettered locally"
  );
  service.stop();

  assert.ok(
    source.advanceCalls.length >= 1,
    "the watermark must advance even though the only row was dead-lettered before any send"
  );
  assert.deepEqual(
    source.advanceCalls.at(-1)?.state.deadLetteredIds,
    ["oversized"],
    "the persisted cursor records the locally-oversized dead-letter it advanced past"
  );
});

test("agent-session sync aborts an active tick when source state resets during hydration", async () => {
  const source = new ResettingSyncSource([
    makeSyncedSession("reset-session", "2026-06-08T12:00:00.000Z"),
  ]);
  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(batch.sessions.map((session) => session.externalSessionId));
      return { accepted: true };
    },
    "target-a"
  );
  source.onLoad = () => service.resetSourceState();

  service.start();
  await flushAgentSessionSync();

  assert.deepEqual(sent, []);
  assert.equal(source.advanceCalls.length, 1);

  source.onLoad = () => undefined;
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(sent, [["reset-session"]]);
  assert.equal(source.advanceCalls.length, 2);
});

test("T-10.9: component inventory lane advances its own SyncState cursor independently of the session lane", async () => {
  const COMPUTE_TARGET = "target-comp-lane";
  const source = new FakeSyncSource([
    makeSyncedSession("sess-comp", "2026-07-10T00:00:00.000Z"),
  ]);

  const componentRow = {
    id: "comp-abc",
    last_seen_at: "2026-07-10T01:00:00.000Z",
  };
  const fullComponent = {
    externalId: "comp-abc",
    componentKind: "mcp",
    componentKey: "myserver",
    firstSeenAt: "2026-07-10T01:00:00.000Z",
    lastSeenAt: "2026-07-10T01:00:00.000Z",
  };

  const sentBatches: AgentSessionSyncTransportPayload[] = [];
  const sentComponents: unknown[] = [];

  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async (batch) => {
      sentBatches.push(batch);
      return { accepted: true };
    },
    listComponentCursorRows: async (_since) => [componentRow],
    loadComponentRows: async (_ids) => [fullComponent],
    sendComponents: async (_payload) => {
      sentComponents.push(_payload);
      return acceptedResult();
    },
  });

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.ok(sentBatches.length >= 1, "session batch was sent");

  assert.ok(sentComponents.length >= 1, "component batch was sent");

  const componentSourceKey = buildAgentComponentSyncSourceKey(COMPUTE_TARGET);
  const sessionSourceKey = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);

  const componentAdvance = source.advanceCalls.find(
    (call) => call.sourceKey === componentSourceKey
  );
  assert.ok(
    componentAdvance,
    `advanceSyncState was called with the component source key (${componentSourceKey})`
  );

  const sessionAdvance = source.advanceCalls.find(
    (call) => call.sourceKey === sessionSourceKey
  );
  assert.ok(
    sessionAdvance,
    `advanceSyncState was called with the session source key (${sessionSourceKey})`
  );

  assert.notEqual(
    componentSourceKey,
    sessionSourceKey,
    "component lane and session lane advance independent SyncState cursors"
  );
});

test("FEA-3425: N consecutive unauthenticated rejections burn no budgets, never dead-letter, and recover on re-auth", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("unauth-session", "2026-06-08T12:00:00.000Z"),
  ]);
  let attempts = 0;
  let authenticated = false;
  const service = makeService(source, async () => {
    attempts += 1;
    if (!authenticated) {
      return {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.Unauthenticated,
      };
    }
    return { accepted: true };
  });

  try {
    await runWithMockedNow(async ({ advance }) => {
      service.start();
      await flushAgentSessionSync();
      for (let i = 1; i < ROUNDS_PAST_EVERY_FAILURE_BUDGET; i += 1) {
        advance(PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS);
        service.refresh();
        await flushAgentSessionSync();
      }
      assert.equal(attempts, ROUNDS_PAST_EVERY_FAILURE_BUDGET);
      assert.equal(service.getSyncProgress().deadLetteredSessions, 0);

      authenticated = true;
      advance(PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS);
      service.refresh();
      await flushAgentSessionSync();
      assert.equal(attempts, ROUNDS_PAST_EVERY_FAILURE_BUDGET + 1);
      assert.equal(service.getSyncProgress().deadLetteredSessions, 0);
    });
  } finally {
    service.stop();
  }
});

test("FEA-3425: target-not-owned rejections defer with budgets intact and recover once identity re-resolves", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("unowned-target-session", "2026-06-08T12:00:00.000Z"),
  ]);
  let attempts = 0;
  let targetOwned = false;
  const service = makeService(source, async () => {
    attempts += 1;
    if (!targetOwned) {
      return {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.TargetNotOwned,
      };
    }
    return { accepted: true };
  });

  try {
    await runWithMockedNow(async ({ advance }) => {
      service.start();
      await flushAgentSessionSync();
      for (let i = 1; i < ROUNDS_PAST_EVERY_FAILURE_BUDGET; i += 1) {
        advance(PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS);
        service.refresh();
        await flushAgentSessionSync();
      }
      assert.equal(attempts, ROUNDS_PAST_EVERY_FAILURE_BUDGET);
      assert.equal(service.getSyncProgress().deadLetteredSessions, 0);

      targetOwned = true;
      advance(PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS);
      service.refresh();
      await flushAgentSessionSync();
      assert.equal(attempts, ROUNDS_PAST_EVERY_FAILURE_BUDGET + 1);
      assert.equal(service.getSyncProgress().deadLetteredSessions, 0);
    });
  } finally {
    service.stop();
  }
});
