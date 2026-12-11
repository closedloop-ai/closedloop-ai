import assert from "node:assert/strict";
import { test } from "vitest";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import {
  type AgentSessionOutboxAdoption,
  buildAgentSessionSyncSourceKey,
  type PersistedSyncState,
  type SessionOutboxEngineState,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  awaitStaleContinuation,
  flushAgentSessionSync,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const TARGET_A = "target-iss-7988-account-a";
const TARGET_B = "target-iss-7988-account-b";
const SOURCE_KEY_A = buildAgentSessionSyncSourceKey(TARGET_A);
const IDENTITY = { organizationId: "org-iss-7988", userId: "user-iss-7988" };

const SESSION_UNDER_B = "session-present-only-under-account-b";
const DEAD_UNDER_A = "session-dead-lettered-under-account-a";
const UPDATED_AT = "2026-08-20T03:29:06.102Z";
const CURSOR_AT_A = "2026-08-20T05:00:00.000Z";
const PERSISTED_UNDER_A: PersistedSyncState = {
  observedTopUpdatedAt: CURSOR_AT_A,
  observedIdsAtTopUpdatedAt: [DEAD_UNDER_A],
  deadLetteredIds: [DEAD_UNDER_A],
};

const BACKED_OFF_SESSION = "session-backed-off-under-account-a";
const NEXT_ATTEMPT_AT = "2099-01-01T00:00:00.000Z";

const EMPTY_ADOPTION: AgentSessionOutboxAdoption = {
  adoptedIds: [],
  declined: 0,
  skippedAlreadyLive: 0,
  retiredSourceKeys: 0,
  parkedRows: 0,
};

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

class DeferredSyncStateSource extends FakeSyncSource {
  readonly readCalled = deferred<void>();
  readonly releaseRead = deferred<PersistedSyncState | null>();
  syncStateReadCount = 0;

  override loadSyncState(
    sourceKey: string
  ): PersistedSyncState | null | Promise<PersistedSyncState | null> {
    this.syncStateReadCount += 1;
    if (this.syncStateReadCount > 1) {
      return super.loadSyncState(sourceKey);
    }
    this.readCalled.resolve();
    return this.releaseRead.promise;
  }
}

class TwoDeferredSyncStateSource extends FakeSyncSource {
  readonly firstRead = deferred<void>();
  readonly releaseFirst = deferred<PersistedSyncState | null>();
  readonly secondRead = deferred<void>();
  readonly releaseSecond = deferred<PersistedSyncState | null>();
  syncStateReadCount = 0;

  override loadSyncState(
    sourceKey: string
  ): PersistedSyncState | null | Promise<PersistedSyncState | null> {
    this.syncStateReadCount += 1;
    if (this.syncStateReadCount === 1) {
      this.firstRead.resolve();
      return this.releaseFirst.promise;
    }
    if (this.syncStateReadCount === 2) {
      this.secondRead.resolve();
      return this.releaseSecond.promise;
    }
    return super.loadSyncState(sourceKey);
  }
}

class DeferredRetryStateSource extends FakeSyncSource {
  readonly readCalled = deferred<void>();
  readonly readResumed = deferred<void>();
  readonly releaseRead = deferred<SessionOutboxEngineState[]>();
  retryStateReadCount = 0;

  override async loadPendingSessionOutboxEngineState(
    sourceKey: string
  ): Promise<SessionOutboxEngineState[]> {
    this.retryStateReadCount += 1;
    if (this.retryStateReadCount > 1) {
      return await super.loadPendingSessionOutboxEngineState(sourceKey);
    }
    this.readCalled.resolve();
    const rows = await this.releaseRead.promise;
    this.readResumed.resolve();
    return rows;
  }
}

class DeferredAdoptionSource extends FakeSyncSource {
  readonly adoptCalled = deferred<void>();
  readonly releaseAdopt = deferred<AgentSessionOutboxAdoption>();
  readonly loadSyncStateCalls: string[] = [];
  adoptionCount = 0;

  override loadSyncState(
    sourceKey: string
  ): PersistedSyncState | null | Promise<PersistedSyncState | null> {
    this.loadSyncStateCalls.push(sourceKey);
    return super.loadSyncState(sourceKey);
  }

  adoptOutboxRowsFromRetiredComputeTargets(): Promise<AgentSessionOutboxAdoption> {
    this.adoptionCount += 1;
    if (this.adoptionCount > 1) {
      return Promise.resolve(EMPTY_ADOPTION);
    }
    this.adoptCalled.resolve();
    return this.releaseAdopt.promise;
  }
}

function makeService(
  source: FakeSyncSource,
  getComputeTargetId: () => string,
  onBatch: (ids: string[]) => void,
  isHttpReady: () => boolean = () => true
): AgentSessionSyncService {
  return new AgentSessionSyncService({
    isHttpReady,
    getSource: () => source,
    getSyncComputeTargetId: getComputeTargetId,
    getSyncIdentity: () => IDENTITY,
    sendBatch: (batch) => {
      onBatch(batch.sessions.map((s) => s.externalSessionId));
      return Promise.resolve({ accepted: true as const });
    },
  });
}

test("ISS-7988: a durable-cursor read that resolves after a target switch must not seed the new identity", async () => {
  gatewayLog.clear();
  const source = new DeferredSyncStateSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, PERSISTED_UNDER_A);
  let computeTargetId = TARGET_A;
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => computeTargetId,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseRead.resolve(PERSISTED_UNDER_A);
  await service.whenSessionSyncSettled();

  assert.ok(
    !source.listUpdatedCursorCalls.some(
      (call) => call.sinceUpdatedAt === CURSOR_AT_A
    ),
    "account A's watermark must never drive an incremental scan issued under account B"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "nor may account A's abandoned rows be set aside under account B"
  );
  service.stop();
});

test("ISS-7988: a durable-cursor read that resolves under an unchanged identity still seeds it", async () => {
  gatewayLog.clear();
  const source = new DeferredSyncStateSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, PERSISTED_UNDER_A);
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => TARGET_A,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  source.releaseRead.resolve(PERSISTED_UNDER_A);
  await service.whenSessionSyncSettled();

  assert.ok(
    source.listUpdatedCursorCalls.some(
      (call) => call.sinceUpdatedAt === CURSOR_AT_A
    ),
    "an unsuperseded cursor read must resume the incremental scan from the persisted watermark"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    1,
    "and must set the persisted dead-letter aside for its own identity"
  );
  service.stop();
});

test("ISS-7988: a discarded cursor read must leave the identity able to re-hydrate when the live key returns", async () => {
  gatewayLog.clear();
  const source = new TwoDeferredSyncStateSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, PERSISTED_UNDER_A);
  let computeTargetId = TARGET_A;
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => computeTargetId,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.firstRead.promise;
  source.releaseFirst.resolve(PERSISTED_UNDER_A);
  await service.whenSessionSyncSettled();
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    1,
    "sanity: A hydrated, so its persisted dead-letter is set aside"
  );

  computeTargetId = TARGET_B;
  service.refresh();
  await source.secondRead.promise;
  computeTargetId = TARGET_A;
  source.releaseSecond.resolve(null);
  await service.whenSessionSyncSettled();
  const readsBeforeReturn = source.syncStateReadCount;

  service.refresh();
  await service.whenSessionSyncSettled();

  assert.ok(
    source.syncStateReadCount > readsBeforeReturn,
    "account A must re-read its persisted cursor once the live key returns \u2014 a stale hydrated key strands it for the life of the process"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    1,
    "and the re-read must actually re-seed A's persisted dead-letter, which B's pass had cleared"
  );
  service.stop();
});

test("ISS-7988: a cursor read that resolves after stop() must not seed the service it was reset out of", async () => {
  gatewayLog.clear();
  const source = new DeferredSyncStateSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, PERSISTED_UNDER_A);
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => TARGET_A,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  service.stop();
  source.releaseRead.resolve(PERSISTED_UNDER_A);
  await flushAgentSessionSync();
  await flushAgentSessionSync();

  const progress = service.getSyncProgress();
  assert.equal(
    progress.pendingBackfillSessions,
    0,
    "a read that resolves into a reset service must not queue work in it"
  );
  assert.equal(
    progress.deadLetteredSessions,
    0,
    "nor re-seed the dead-letters that reset just cleared"
  );
});

test("ISS-7988: a retry-state read that resolves after a target switch must not seed the new identity's backoff", async () => {
  gatewayLog.clear();
  const source = new DeferredRetryStateSource([
    makeSyncedSession(BACKED_OFF_SESSION, UPDATED_AT),
  ]);
  source.recordOutboxRetry(
    SOURCE_KEY_A,
    BACKED_OFF_SESSION,
    3,
    NEXT_ATTEMPT_AT,
    "ingestion_failed",
    null
  );
  let computeTargetId = TARGET_A;
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => computeTargetId,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseRead.resolve([
    {
      id: BACKED_OFF_SESSION,
      attemptCount: 3,
      permanentAttemptCount: 0,
      deadLetterRecoveryCount: 0,
      nextAttemptAt: NEXT_ATTEMPT_AT,
      lastError: "ingestion_failed",
      laneStalledSince: null,
    },
  ]);
  await service.whenSessionSyncSettled();
  service.refresh();
  await service.whenSessionSyncSettled();

  assert.ok(
    sent.flat().includes(BACKED_OFF_SESSION),
    "account B must upload its own session rather than inherit account A's persisted backoff"
  );
  service.stop();
});

test("ISS-7988: a retry-state read that resolves under an unchanged identity still honours the persisted backoff", async () => {
  gatewayLog.clear();
  const source = new DeferredRetryStateSource([
    makeSyncedSession(BACKED_OFF_SESSION, UPDATED_AT),
  ]);
  source.recordOutboxRetry(
    SOURCE_KEY_A,
    BACKED_OFF_SESSION,
    3,
    NEXT_ATTEMPT_AT,
    "ingestion_failed",
    null
  );
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => TARGET_A,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  source.releaseRead.resolve([
    {
      id: BACKED_OFF_SESSION,
      attemptCount: 3,
      permanentAttemptCount: 0,
      deadLetterRecoveryCount: 0,
      nextAttemptAt: NEXT_ATTEMPT_AT,
      lastError: "ingestion_failed",
      laneStalledSince: null,
    },
  ]);
  await service.whenSessionSyncSettled();

  assert.ok(
    !sent.flat().includes(BACKED_OFF_SESSION),
    "an unsuperseded retry-state read must defer the row its own persisted deadline covers"
  );
  assert.equal(
    service.getSyncProgress().pendingBackfillSessions,
    1,
    "and the row stays queued rather than being dropped"
  );
  service.stop();
});

test("ISS-7988: a retry-state read discarded on a dropped socket is re-read after reconnect", async () => {
  gatewayLog.clear();
  const source = new DeferredRetryStateSource([
    makeSyncedSession(BACKED_OFF_SESSION, UPDATED_AT),
  ]);
  source.recordOutboxRetry(
    SOURCE_KEY_A,
    BACKED_OFF_SESSION,
    3,
    NEXT_ATTEMPT_AT,
    "ingestion_failed",
    null
  );
  let httpReady = true;
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => TARGET_A,
    (ids) => sent.push(ids),
    () => httpReady
  );

  service.start();
  await source.readCalled.promise;
  httpReady = false;
  source.releaseRead.resolve([
    {
      id: BACKED_OFF_SESSION,
      attemptCount: 3,
      permanentAttemptCount: 0,
      deadLetterRecoveryCount: 0,
      nextAttemptAt: NEXT_ATTEMPT_AT,
      lastError: "ingestion_failed",
      laneStalledSince: null,
    },
  ]);
  await service.whenSessionSyncSettled();
  assert.equal(
    source.retryStateReadCount,
    1,
    "sanity: while the socket is down no further pass reads the retry state"
  );

  httpReady = true;
  service.refresh();
  await service.whenSessionSyncSettled();

  assert.ok(
    source.retryStateReadCount >= 2,
    "the discarded retry-state read must be retried once the socket returns, not skipped for the life of the process"
  );
  assert.ok(
    !sent.flat().includes(BACKED_OFF_SESSION),
    "and the re-read budget must be honoured \u2014 the row stays deferred behind its persisted deadline"
  );
  service.stop();
});

test("ISS-7988: a stranded-outbox adoption that resolves after a target switch must not continue under the old key", async () => {
  gatewayLog.clear();
  const source = new DeferredAdoptionSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, PERSISTED_UNDER_A);
  let computeTargetId = TARGET_A;
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => computeTargetId,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.adoptCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseAdopt.resolve(EMPTY_ADOPTION);
  await service.whenSessionSyncSettled();

  assert.ok(
    !source.loadSyncStateCalls.includes(SOURCE_KEY_A),
    "a hydration whose identity moved during the adoption must not go on to read the superseded key's cursor"
  );
  service.stop();
});

test("ISS-7988: a stranded-outbox adoption that resolves under an unchanged identity continues the hydration", async () => {
  gatewayLog.clear();
  const source = new DeferredAdoptionSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, PERSISTED_UNDER_A);
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => TARGET_A,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.adoptCalled.promise;
  source.releaseAdopt.resolve(EMPTY_ADOPTION);
  await service.whenSessionSyncSettled();

  assert.ok(
    source.loadSyncStateCalls.includes(SOURCE_KEY_A),
    "an unsuperseded adoption must go on to hydrate its own identity's cursor"
  );
  service.stop();
});

test("ISS-7988: a retry-state read discarded after the cursor seeded must abandon the pass, not just re-arm", async () => {
  gatewayLog.clear();
  const source = new DeferredRetryStateSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, PERSISTED_UNDER_A);
  let computeTargetId = TARGET_A;
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => computeTargetId,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseRead.resolve([]);
  await service.whenSessionSyncSettled();

  assert.ok(
    !source.listUpdatedCursorCalls.some(
      (call) => call.sinceUpdatedAt === CURSOR_AT_A
    ),
    "account A's watermark must never drive an incremental scan issued under account B"
  );
  service.stop();
});

test("ISS-7988: a retry-state read that resolves unsuperseded still resumes at the persisted watermark", async () => {
  gatewayLog.clear();
  const source = new DeferredRetryStateSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, PERSISTED_UNDER_A);
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => TARGET_A,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  source.releaseRead.resolve([]);
  await service.whenSessionSyncSettled();

  assert.ok(
    source.listUpdatedCursorCalls.some(
      (call) => call.sinceUpdatedAt === CURSOR_AT_A
    ),
    "an unsuperseded hydration must resume the incremental scan from its own persisted watermark"
  );
  service.stop();
});

test("ISS-7988: a re-arm that fires against a same-key re-hydration costs one redundant read and no state", async () => {
  gatewayLog.clear();
  const source = new DeferredRetryStateSource([
    makeSyncedSession(BACKED_OFF_SESSION, UPDATED_AT),
  ]);
  source.recordOutboxRetry(
    SOURCE_KEY_A,
    BACKED_OFF_SESSION,
    3,
    NEXT_ATTEMPT_AT,
    "ingestion_failed",
    null
  );
  const sent: string[][] = [];
  const service = makeService(
    source,
    () => TARGET_A,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;

  service.stop();
  service.start();
  await service.whenSessionSyncSettled();
  assert.equal(
    source.retryStateReadCount,
    2,
    "sanity: the restart re-hydrated the same identity rather than short-circuiting"
  );
  const readsBeforeReArm = source.retryStateReadCount;

  source.releaseRead.resolve([
    {
      id: BACKED_OFF_SESSION,
      attemptCount: 3,
      permanentAttemptCount: 0,
      deadLetterRecoveryCount: 0,
      nextAttemptAt: NEXT_ATTEMPT_AT,
      lastError: "ingestion_failed",
      laneStalledSince: null,
    },
  ]);
  await awaitStaleContinuation(
    source.readResumed.promise,
    "the parked retry-state read to resume"
  );

  assert.ok(
    !sent.flat().includes(BACKED_OFF_SESSION),
    "a false-positive re-arm clears the MARKER, never the derived state — the budget pass 2 seeded still defers the row"
  );

  service.refresh();
  await service.whenSessionSyncSettled();

  assert.ok(
    source.retryStateReadCount > readsBeforeReArm,
    "and the cost is a redundant re-read on the next pass, which is idempotent — not a stranded identity"
  );
  assert.ok(
    !sent.flat().includes(BACKED_OFF_SESSION),
    "the re-read re-seeds the same persisted deadline, so the row stays deferred across it"
  );
  service.stop();
});
