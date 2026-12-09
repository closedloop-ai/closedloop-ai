import assert from "node:assert/strict";
import { test } from "vitest";
import {
  MAX_CONSECUTIVE_VALIDATION_FAILED,
  MAX_DEAD_LETTERED_IDS,
  SESSION_LANE_STALL_CEILING_MS,
  VALIDATION_FAILED_BACKOFF_MS,
} from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import type {
  AgentSessionSyncTransportPayload,
  SyncedAgentSession,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import type { DeadLetterLifecycleDeps } from "../src/main/agent-sync/agent-session-sync-dead-letter-lifecycle.js";
import { markDeadLettered } from "../src/main/agent-sync/agent-session-sync-dead-letter-lifecycle.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import type { DesktopAgentSessionsAck } from "../src/main/cloud/cloud-protocol.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import { laneReArmDelayMs } from "../src/shared/lane-give-up.js";
import {
  flushAgentSessionSync,
  makeServiceWithIdentity,
  runWithMockedNow,
} from "./agent-session-sync-service-fixtures.js";
import { deferred } from "./deferred.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

test("agent-session sync drains multiple set-aside dead-letters one per idle cycle after each success", async () => {
  const top = "2026-06-08T12:05:00.000Z";
  const source = new FakeSyncSource([
    makeSyncedSession("dl-a", "2026-06-08T12:00:00.000Z"),
    makeSyncedSession("dl-b", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("top", top),
  ]);
  const key = buildAgentSessionSyncSourceKey("target-a");
  source.seedSyncState(key, {
    observedTopUpdatedAt: top,
    observedIdsAtTopUpdatedAt: ["top"],
    deadLetteredIds: ["dl-a", "dl-b"],
  });

  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(batch.sessions.map((session) => session.externalSessionId));
      return Promise.resolve({ accepted: true as const });
    },
    "target-a"
  );

  service.start();
  await flushAgentSessionSync();
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    1,
    "the first idle cycle promotes exactly one set-aside dead-letter"
  );

  service.refresh();
  await flushAgentSessionSync();
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "a second idle cycle promotes the remaining dead-letter after the first drained"
  );
  service.stop();

  assert.deepEqual(
    sent,
    [["dl-a"], ["dl-b"]],
    "both dead-letters reach the cloud, one per idle cycle, in insertion order"
  );
});

test("agent-session sync caps the persisted dead-letter set at MAX_DEAD_LETTERED_IDS on resume", async () => {
  const overCap = MAX_DEAD_LETTERED_IDS + 25;
  const seededDeadIds = Array.from({ length: overCap }, (_, i) => `dl-${i}`);
  const top = "2026-06-08T12:05:00.000Z";
  const source = new FakeSyncSource([
    makeSyncedSession("top", top),
    makeSyncedSession("new", "2026-06-08T12:06:00.000Z"),
  ]);
  const key = buildAgentSessionSyncSourceKey("target-a");
  source.seedSyncState(key, {
    observedTopUpdatedAt: top,
    observedIdsAtTopUpdatedAt: ["top"],
    deadLetteredIds: seededDeadIds,
  });

  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      const ids = batch.sessions.map((session) => session.externalSessionId);
      return Promise.resolve(
        ids.some((id) => id.startsWith("dl-"))
          ? {
              accepted: false as const,
              reason: DesktopAgentSessionsAckReason.ValidationFailed,
            }
          : { accepted: true as const }
      );
    },
    "target-a"
  );

  service.start();
  await flushAgentSessionSync();

  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    MAX_DEAD_LETTERED_IDS,
    "the seeded dead-letter set is bounded to the cap on resume"
  );
  service.stop();
  const persistedLengths = source.advanceCalls.map(
    (call) => call.state.deadLetteredIds.length
  );
  assert.ok(
    persistedLengths.every((length) => length <= MAX_DEAD_LETTERED_IDS),
    "no persisted cursor may exceed MAX_DEAD_LETTERED_IDS"
  );
  assert.ok(
    persistedLengths.includes(MAX_DEAD_LETTERED_IDS),
    "the rewritten persisted cursor is capped at MAX_DEAD_LETTERED_IDS"
  );
  const cappedState = source.advanceCalls.find(
    (call) => call.state.deadLetteredIds.length === MAX_DEAD_LETTERED_IDS
  )?.state;
  assert.ok(
    !cappedState?.deadLetteredIds.includes("dl-0"),
    "the oldest dead-letters are evicted first"
  );
  assert.ok(
    cappedState?.deadLetteredIds.includes(`dl-${overCap - 1}`),
    "the most-recently-recorded dead-letters are retained"
  );
});

test("ISS-7216: a dead-letter evicted by the cap is returned to the durable pending outbox, not forgotten", async () => {
  const overCap = MAX_DEAD_LETTERED_IDS + 25;
  const seededDeadIds = Array.from({ length: overCap }, (_, i) => `dl-${i}`);
  const top = "2026-06-08T12:05:00.000Z";
  const evictedId = "dl-0";
  const retainedId = `dl-${MAX_DEAD_LETTERED_IDS}`;
  const source = new FakeSyncSource([
    makeSyncedSession(evictedId, "2026-06-08T11:00:00.000Z"),
    makeSyncedSession(retainedId, "2026-06-08T11:01:00.000Z"),
    makeSyncedSession("top", top),
  ]);
  const key = buildAgentSessionSyncSourceKey("target-a");
  source.seedSyncState(key, {
    observedTopUpdatedAt: top,
    observedIdsAtTopUpdatedAt: ["top"],
    deadLetteredIds: seededDeadIds,
  });
  source.seedOutbox(key, evictedId, "dead_lettered");
  source.seedOutbox(key, retainedId, "dead_lettered");

  const service = makeServiceWithIdentity(
    source,
    () =>
      Promise.resolve({
        accepted: false as const,
        reason: DesktopAgentSessionsAckReason.Unauthenticated,
      }),
    "target-a"
  );
  service.start();
  await flushAgentSessionSync();
  service.stop();

  const pendingIds = await source.loadPendingOutboxIds(key);
  assert.ok(
    pendingIds.includes(evictedId),
    "an evicted dead-letter must be handed back to the pending outbox so it stays re-discoverable"
  );
  assert.ok(
    !pendingIds.includes(retainedId),
    "a dead-letter still inside the cap is NOT re-pended — the eviction is what re-pends, and this proves the assertion above can distinguish the two"
  );
});

test("ISS-7216: the LIVE dead-letter path enforces the cap, and the eviction it triggers re-pends", async () => {
  const probe = makeCapProbe(() => Promise.resolve(true));
  const { deps, deadLetteredIds, handedOff } = probe;

  for (let i = 0; i < MAX_DEAD_LETTERED_IDS; i += 1) {
    markDeadLettered(`dl-${i}`, true, "ingestion_failed", 5, null, deps);
  }
  assert.equal(
    deadLetteredIds.size,
    MAX_DEAD_LETTERED_IDS,
    "the set fills to the cap without evicting"
  );
  assert.deepEqual(
    handedOff,
    [],
    "no eviction has happened yet, so nothing has been handed back to the outbox"
  );

  markDeadLettered("dl-overflow", true, "ingestion_failed", 5, null, deps);
  assert.deepEqual(
    handedOff,
    ["dl-0"],
    "the evicted oldest id — and only it — is handed back to the durable pending outbox"
  );
  await flushAgentSessionSync();
  assert.equal(
    deadLetteredIds.size,
    MAX_DEAD_LETTERED_IDS,
    "the live dead-letter path enforces the cap"
  );
  assert.ok(
    !deadLetteredIds.has("dl-0"),
    "the evicted id is gone from the in-memory set once its re-pend is confirmed"
  );
});

test("ISS-7216: a durable re-pend that THROWS must not lose the evicted dead-letter", async () => {
  const overCap = MAX_DEAD_LETTERED_IDS + 25;
  const evictedId = "dl-0";
  class RejectingRePendSource extends FakeSyncSource {
    rePendAttempts = 0;
    override reEnqueueRecoveredDeadLetter(): Promise<boolean> {
      this.rePendAttempts += 1;
      return Promise.reject(new Error("db-host exited"));
    }
  }
  const source = new RejectingRePendSource(capFixtureSessions(evictedId));
  const key = seedOverCapCursor(source, "cap-a", overCap, evictedId);

  const service = makeServiceWithIdentity(
    source,
    acceptFreshRejectDeadLetters,
    "cap-a"
  );
  service.start();
  await flushAgentSessionSync();

  assert.ok(
    source.rePendAttempts > 0,
    "the eviction did attempt the durable hand-off (otherwise this proves nothing)"
  );
  assert.deepEqual(
    await source.loadPendingOutboxIds(key),
    [],
    "the write rejected, so the row was NOT re-pended — this is the failure being survived"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    overCap,
    "no id is released on a failed hand-off; the in-memory set still holds every one"
  );
  service.stop();
  assert.ok(
    persistedDeadLetterSets(source).some((ids) => ids.includes(evictedId)),
    "the evicted id is still written to the persisted cursor, so a restart sets it aside again — degraded to 're-discovered later', never 'lost'"
  );
});

test("ISS-7216: a durable re-pend that reports ZERO ROWS without throwing must not lose the evicted dead-letter", async () => {
  const overCap = MAX_DEAD_LETTERED_IDS + 25;
  const evictedId = "dl-0";
  class NoOpRePendSource extends FakeSyncSource {
    rePendAttempts = 0;
    override reEnqueueRecoveredDeadLetter(): Promise<boolean> {
      this.rePendAttempts += 1;
      return Promise.resolve(false);
    }
  }
  const source = new NoOpRePendSource(capFixtureSessions(evictedId));
  const key = seedOverCapCursor(source, "cap-b", overCap, evictedId);

  const service = makeServiceWithIdentity(
    source,
    acceptFreshRejectDeadLetters,
    "cap-b"
  );
  service.start();
  await flushAgentSessionSync();

  assert.ok(
    source.rePendAttempts > 0,
    "the eviction did attempt the durable hand-off (otherwise this proves nothing)"
  );
  assert.deepEqual(
    await source.loadPendingOutboxIds(key),
    [],
    "the update matched nothing, so the row is still dead_lettered — invisible to every durable re-entry door"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    overCap,
    "an unconfirmed hand-off releases nothing; the in-memory set still holds every id"
  );
  service.stop();
  assert.ok(
    persistedDeadLetterSets(source).some((ids) => ids.includes(evictedId)),
    "the evicted id is still written to the persisted cursor, so the session keeps a path back"
  );
});

test("agent-session sync sets a persisted validation_failed row aside on restart and revisits it last", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("bad", "2026-06-08T12:00:00.000Z"),
  ]);
  const first = makeServiceWithIdentity(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
    }),
    "target-a"
  );
  await runWithMockedNow(async ({ advance }) => {
    first.start();
    await flushAgentSessionSync();
    for (let i = 1; i < MAX_CONSECUTIVE_VALIDATION_FAILED; i += 1) {
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      first.refresh();
      await flushAgentSessionSync();
    }
  });
  first.stop();
  assert.ok(
    source.advanceCalls.length >= 1,
    "the cursor must persist, recording the validation_failed id"
  );
  assert.deepEqual(source.advanceCalls.at(-1)?.state.deadLetteredIds, ["bad"]);

  source.listAllCursorCallCount = 0;
  const sent: string[][] = [];
  const restarted = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(batch.sessions.map((session) => session.externalSessionId));
      return Promise.resolve({ accepted: true as const });
    },
    "target-a"
  );
  restarted.start();
  await flushAgentSessionSync();
  restarted.refresh();
  await flushAgentSessionSync();
  restarted.stop();

  assert.equal(
    source.listAllCursorCallCount,
    0,
    "resume must skip the full re-walk (listAllSessionCursorRows) via the persisted cursor"
  );
  assert.deepEqual(
    sent,
    [["bad"]],
    "the set-aside dead-letter is revisited last and re-attempted once queues drain"
  );
});

test("FEA-2258: a dead-lettered ingestion_failed row is recorded, set aside on restart, and revisited last", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("recovers", "2026-06-08T12:00:00.000Z"),
  ]);
  const first = makeServiceWithIdentity(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    }),
    "target-a"
  );
  const originMs = Date.parse("2026-06-08T12:00:00.000Z");
  await runWithMockedNow(async ({ advance }) => {
    first.start();
    await flushAgentSessionSync();
    advance(SESSION_LANE_STALL_CEILING_MS + 1);
    first.refresh();
    await flushAgentSessionSync();
  }, originMs);
  first.stop();
  assert.ok(
    source.advanceCalls.length >= 1,
    "the cursor must advance, recording the dead-lettered session"
  );
  assert.deepEqual(source.advanceCalls.at(-1)?.state.deadLetteredIds, [
    "recovers",
  ]);

  source.listAllCursorCallCount = 0;
  const sent: string[][] = [];
  const restarted = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(batch.sessions.map((session) => session.externalSessionId));
      return Promise.resolve({ accepted: true as const });
    },
    "target-a"
  );
  await runWithMockedNow(
    async () => {
      restarted.start();
      await flushAgentSessionSync();
      restarted.refresh();
      await flushAgentSessionSync();
    },
    originMs + SESSION_LANE_STALL_CEILING_MS + laneReArmDelayMs(1) + 2
  );
  restarted.stop();

  assert.equal(
    source.listAllCursorCallCount,
    0,
    "resume must skip the full re-walk via the persisted cursor"
  );
  assert.deepEqual(
    sent,
    [["recovers"]],
    "the set-aside dead-letter is revisited last and re-attempted once queues drain"
  );
});

test("agent-session sync drains pending work before any dead-letter, and revisits dead-letters once per idle cycle", async () => {
  const top = "2026-06-08T12:05:00.000Z";
  const source = new FakeSyncSource([
    makeSyncedSession("dl", "2026-06-08T12:00:00.000Z"),
    makeSyncedSession("top", top),
    makeSyncedSession("new", "2026-06-08T12:06:00.000Z"),
  ]);
  const key = buildAgentSessionSyncSourceKey("target-a");
  source.seedSyncState(key, {
    observedTopUpdatedAt: top,
    observedIdsAtTopUpdatedAt: ["top"],
    deadLetteredIds: ["dl"],
  });

  const sent: string[][] = [];
  const newWorkPhase = { started: false };
  const new2Sent = deferred();
  const deferredRetrySent = deferred();
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      const ids = batch.sessions.map((session) => session.externalSessionId);
      sent.push(ids);
      if (newWorkPhase.started) {
        if (ids.includes("new2")) {
          new2Sent.resolve();
        } else if (ids.includes("dl")) {
          deferredRetrySent.resolve();
        }
      }
      return Promise.resolve(
        ids.includes("dl")
          ? {
              accepted: false as const,
              reason: DesktopAgentSessionsAckReason.ValidationFailed,
            }
          : { accepted: true as const }
      );
    },
    "target-a"
  );

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    assert.deepEqual(
      sent.at(-1),
      ["new"],
      "genuinely-new incremental work drains before any dead-letter retry"
    );
    assert.equal(service.getSyncProgress().deadLetteredSessions, 1);

    service.refresh();
    await flushAgentSessionSync();
    assert.deepEqual(
      sent.at(-1),
      ["dl"],
      "once queues drain, the set-aside dead-letter is revisited exactly once"
    );
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      0,
      "the revisited validation_failed row re-enters its retry budget (deferred), leaving the dead-letter set"
    );

    const sentCountBeforeIdleTick = sent.length;
    service.refresh();
    await flushAgentSessionSync();
    assert.equal(
      sent.length,
      sentCountBeforeIdleTick,
      "the deferred revisit is not re-sent until its backoff elapses or new work starts a fresh cycle"
    );

    const sentBeforeNewWork = sent.length;
    newWorkPhase.started = true;
    source.upsert(makeSyncedSession("new2", "2026-06-08T12:07:00.000Z"));
    advance(60_000);
    service.refresh();
    await new2Sent.promise;
    service.refresh();
    await deferredRetrySent.promise;
    assert.deepEqual(
      sent.slice(sentBeforeNewWork, sentBeforeNewWork + 2),
      [["new2"], ["dl"]],
      "genuinely-new work drains before the deferred retry, which is re-attempted once its backoff elapses"
    );
  });

  service.stop();
});

function capFixtureSessions(evictedId: string): SyncedAgentSession[] {
  return [
    makeSyncedSession(evictedId, "2026-06-08T11:00:00.000Z"),
    makeSyncedSession(CAP_FIXTURE_TOP, "2026-06-08T12:05:00.000Z"),
    makeSyncedSession("fresh", "2026-06-08T12:06:00.000Z"),
  ];
}

function seedOverCapCursor(
  source: FakeSyncSource,
  targetId: string,
  overCap: number,
  evictedId: string
): string {
  const key = buildAgentSessionSyncSourceKey(targetId);
  source.seedSyncState(key, {
    observedTopUpdatedAt: CAP_FIXTURE_TOP_UPDATED_AT,
    observedIdsAtTopUpdatedAt: [CAP_FIXTURE_TOP],
    deadLetteredIds: Array.from({ length: overCap }, (_, i) => `dl-${i}`),
  });
  source.seedOutbox(key, evictedId, "dead_lettered");
  return key;
}

function acceptFreshRejectDeadLetters(
  batch: AgentSessionSyncTransportPayload
): Promise<DesktopAgentSessionsAck> {
  const ids = batch.sessions.map((session) => session.externalSessionId);
  return Promise.resolve(
    ids.some((id) => id.startsWith("dl-"))
      ? {
          accepted: false as const,
          reason: DesktopAgentSessionsAckReason.ValidationFailed,
        }
      : { accepted: true as const }
  );
}

function persistedDeadLetterSets(source: FakeSyncSource): string[][] {
  return source.advanceCalls.map((call) => call.state.deadLetteredIds);
}

function makeCapProbe(handOff: (id: string) => Promise<boolean>): {
  deps: DeadLetterLifecycleDeps;
  deadLetteredIds: Map<string, number>;
  handedOff: string[];
} {
  const handedOff: string[] = [];
  const deadLetteredIds = new Map<string, number>();
  const deps: DeadLetterLifecycleDeps = {
    deadLetteredIds,
    deadLetterCountById: new Map<string, number>(),
    chunkValidationCycleById: new Map<string, number>(),
    ackOmittedCycleById: new Map<string, number>(),
    backfillQueue: [],
    backfillQueuedIds: new Set<string>(),
    incrementalQueue: [],
    incrementalQueuedIds: new Set<string>(),
    hasPendingChunks: () => false,
    isHistoricalBackfillEnabled: () => true,
    wasDeadLetterRevisitedThisIdleCycle: () => false,
    setDeadLetterRevisitedThisIdleCycle: () => undefined,
    clearFailureStateForId: () => undefined,
    recordOutboxDeadLetter: () => undefined,
    recordOutboxReEnqueue: (id) => {
      handedOff.push(id);
      return handOff(id);
    },
    logInfo: () => undefined,
    logWarn: () => undefined,
  };
  return { deps, deadLetteredIds, handedOff };
}

const CAP_FIXTURE_TOP = "top";
const CAP_FIXTURE_TOP_UPDATED_AT = "2026-06-08T12:05:00.000Z";
