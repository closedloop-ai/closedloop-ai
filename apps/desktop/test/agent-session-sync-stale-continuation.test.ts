import assert from "node:assert/strict";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import { flushAgentSessionSync } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const TARGET_A = "target-iss-6031-account-a";
const TARGET_B = "target-iss-6031-account-b";
const SOURCE_KEY_A = buildAgentSessionSyncSourceKey(TARGET_A);
const SESSION_ID = "session-selected-under-account-a";
const UPDATED_AT = "2026-08-12T03:29:06.102Z";
const SESSION_UNDER_B = "session-present-only-under-account-b";
const DEAD_UNDER_A = "session-dead-lettered-under-account-a";
const CURSOR_AT_A = "2026-08-12T05:00:00.000Z";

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

class DeferredProbeSource extends FakeSyncSource {
  readonly probeCalled = deferred<void>();
  readonly releaseProbe = deferred<string[]>();

  override findExistingSessionIds(ids: string[]): string[] | Promise<string[]> {
    this.findExistingSessionIdCalls.push(ids);
    this.probeCalled.resolve();
    return this.releaseProbe.promise;
  }
}

class DeferredOutboxSource extends FakeSyncSource {
  readonly readCalled = deferred<void>();
  readonly releaseRead = deferred<string[]>();
  outboxReadCount = 0;

  override loadPendingOutboxIds(
    sourceKey: string
  ): string[] | Promise<string[]> {
    this.outboxReadCount += 1;
    if (this.outboxReadCount === 1) {
      return this.pendingOutboxIds(sourceKey);
    }
    this.readCalled.resolve();
    return this.releaseRead.promise;
  }
}

class DeferredResumeOutboxSource extends FakeSyncSource {
  readonly readCalled = deferred<void>();
  readonly releaseRead = deferred<string[]>();
  outboxReadCount = 0;

  override loadPendingOutboxIds(
    _sourceKey: string
  ): string[] | Promise<string[]> {
    this.outboxReadCount += 1;
    if (this.outboxReadCount > 1) {
      return [];
    }
    this.readCalled.resolve();
    return this.releaseRead.promise;
  }
}

class ReconnectingResumeOutboxSource extends FakeSyncSource {
  readonly readCalled = deferred<void>();
  readonly releaseRead = deferred<string[]>();
  outboxReadCount = 0;

  override loadPendingOutboxIds(
    sourceKey: string
  ): string[] | Promise<string[]> {
    this.outboxReadCount += 1;
    if (this.outboxReadCount > 1) {
      return this.pendingOutboxIds(sourceKey);
    }
    this.readCalled.resolve();
    return this.releaseRead.promise;
  }
}

function makeService(
  getSource: () => FakeSyncSource,
  getComputeTargetId: () => string,
  onBatch: (ids: string[]) => void,
  isHttpReady: () => boolean = () => true
): AgentSessionSyncService {
  return new AgentSessionSyncService({
    isHttpReady,
    getSource,
    getSyncComputeTargetId: getComputeTargetId,
    sendBatch: (batch) => {
      onBatch(batch.sessions.map((s) => s.externalSessionId));
      return Promise.resolve({ accepted: true as const });
    },
  });
}

function owedSession(): SyncedAgentSession {
  return makeSyncedSession(SESSION_ID, UPDATED_AT);
}

test("ISS-6031: a presence probe that resolves after stop() disposes of nothing", async () => {
  gatewayLog.clear();
  const source = new DeferredProbeSource([owedSession()]);
  source.seedOutbox(SOURCE_KEY_A, SESSION_ID);
  const sent: string[][] = [];
  const service = makeService(
    () => source,
    () => TARGET_A,
    (ids) => sent.push(ids)
  );

  service.start();
  source.deleteSession(SESSION_ID);
  await source.probeCalled.promise;

  service.stop();
  source.releaseProbe.resolve([]);
  await flushAgentSessionSync();
  await flushAgentSessionSync();

  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "a superseded probe must not repopulate the dead-letter set a reset just cleared"
  );
  const row = [...source.outbox.values()].find(
    (entry) => entry.sourceKey === SOURCE_KEY_A && entry.id === SESSION_ID
  );
  assert.equal(
    row?.status,
    "pending",
    "and must not flip the durable outbox row of the previous generation"
  );
  assert.deepEqual(sent, [], "nothing is sent after stop()");
});

test("ISS-6031: an outbox read that resolves after a target switch queues nothing from the old account", async () => {
  gatewayLog.clear();
  const source = new DeferredOutboxSource([]);
  let computeTargetId = TARGET_A;
  const sent: string[][] = [];
  const service = makeService(
    () => source,
    () => computeTargetId,
    (ids) => sent.push(ids)
  );

  service.start();
  await flushAgentSessionSync();
  source.seedOutbox(SOURCE_KEY_A, SESSION_ID);
  service.refresh();
  await source.readCalled.promise;

  computeTargetId = TARGET_B;
  service.resetSourceState();
  source.releaseRead.resolve([SESSION_ID]);
  await flushAgentSessionSync();
  await flushAgentSessionSync();

  const progress = service.getSyncProgress();
  assert.equal(
    progress.pendingBackfillSessions,
    0,
    "ids read under account A must not be fed onto account B's backfill lane"
  );
  assert.equal(
    progress.pendingIncrementalSessions,
    0,
    "nor onto its incremental lane"
  );
  assert.ok(
    !sent.flat().includes(SESSION_ID),
    "and therefore can never upload under the wrong account"
  );
  service.stop();
});

test("ISS-6031: an outbox read that resolves after stop() queues nothing", async () => {
  gatewayLog.clear();
  const source = new DeferredOutboxSource([]);
  const sent: string[][] = [];
  const service = makeService(
    () => source,
    () => TARGET_A,
    (ids) => sent.push(ids)
  );

  service.start();
  await flushAgentSessionSync();
  source.seedOutbox(SOURCE_KEY_A, SESSION_ID);
  service.refresh();
  await source.readCalled.promise;
  service.stop();
  source.releaseRead.resolve([SESSION_ID]);
  await flushAgentSessionSync();
  await flushAgentSessionSync();

  assert.equal(
    service.getSyncProgress().pendingBackfillSessions,
    0,
    "a stopped service must not resurrect a queue the stop just cleared"
  );
  assert.deepEqual(sent, [], "and must not send after stop()");
});

test("ISS-6067: a resume outbox read that resolves after stop() queues nothing", async () => {
  gatewayLog.clear();
  const source = new DeferredResumeOutboxSource([]);
  source.seedOutbox(SOURCE_KEY_A, SESSION_ID);
  const sent: string[][] = [];
  const service = makeService(
    () => source,
    () => TARGET_A,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  service.stop();
  source.releaseRead.resolve([SESSION_ID]);
  await service.whenSessionSyncSettled();

  assert.equal(
    service.getSyncProgress().pendingBackfillSessions,
    0,
    "a superseded resume read must not repopulate the backfill queue the stop just cleared"
  );
  assert.deepEqual(sent, [], "nothing is sent after stop()");
});

test("ISS-6067: a resume outbox read that resolves after a target switch queues nothing from the old account", async () => {
  gatewayLog.clear();
  const source = new DeferredResumeOutboxSource([]);
  source.seedOutbox(SOURCE_KEY_A, SESSION_ID);
  let computeTargetId = TARGET_A;
  const sent: string[][] = [];
  const service = makeService(
    () => source,
    () => computeTargetId,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseRead.resolve([SESSION_ID]);
  await service.whenSessionSyncSettled();

  const progress = service.getSyncProgress();
  assert.equal(
    progress.pendingBackfillSessions,
    0,
    "ids read under account A must not be fed onto account B's backfill lane"
  );
  assert.equal(
    progress.pendingIncrementalSessions,
    0,
    "nor onto its incremental lane"
  );
  assert.equal(
    progress.deadLetteredSessions,
    0,
    "an id that leaks onto account B's lane is disposed of there \u2014 nothing read under account A may reach a disposition under B"
  );
  const row = [...source.outbox.values()].find(
    (entry) => entry.sourceKey === SOURCE_KEY_A && entry.id === SESSION_ID
  );
  assert.equal(
    row?.status,
    OutboxStatus.Pending,
    "and account A's durable row stays owed rather than being settled by account B's lane"
  );
  assert.ok(
    !sent.flat().includes(SESSION_ID),
    "and therefore can never upload under the wrong account"
  );
  service.stop();
});

test("ISS-6067: a resume outbox read that resolves while the source state is unchanged re-enqueues", async () => {
  gatewayLog.clear();
  const source = new DeferredResumeOutboxSource([]);
  source.seedOutbox(SOURCE_KEY_A, SESSION_ID);
  const sent: string[][] = [];
  const service = makeService(
    () => source,
    () => TARGET_A,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  source.releaseRead.resolve([SESSION_ID]);
  await service.whenSessionSyncSettled();

  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    1,
    "an unsuperseded resume read must feed its ids onto the lane, where the empty store disposes of them"
  );
  const row = [...source.outbox.values()].find(
    (entry) => entry.sourceKey === SOURCE_KEY_A && entry.id === SESSION_ID
  );
  assert.notEqual(
    row?.status,
    OutboxStatus.Pending,
    "and account A's durable row is settled by account A's own lane rather than left owed"
  );
  service.stop();
});

test("ISS-6067: a resume outbox read discarded on a dropped socket is re-read after reconnect", async () => {
  gatewayLog.clear();
  const source = new ReconnectingResumeOutboxSource([]);
  source.seedOutbox(SOURCE_KEY_A, SESSION_ID);
  let httpReady = true;
  const sent: string[][] = [];
  const service = makeService(
    () => source,
    () => TARGET_A,
    (ids) => sent.push(ids),
    () => httpReady
  );

  service.start({ historicalBackfill: false });
  await source.readCalled.promise;
  httpReady = false;
  source.releaseRead.resolve([SESSION_ID]);
  await service.whenSessionSyncSettled();
  assert.equal(
    source.outboxReadCount,
    1,
    "sanity: while the socket is down no further pass reads the outbox"
  );

  httpReady = true;
  service.refresh();
  await service.whenSessionSyncSettled();

  assert.ok(
    source.outboxReadCount >= 2,
    "the discarded resume read must be retried once the socket returns, not skipped for the life of the process"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    1,
    "and the re-read ids must actually reach a lane"
  );
  service.stop();
});

test("ISS-6067: a discarded resume read must not hand the old target's derived state to the next one", async () => {
  gatewayLog.clear();
  const source = new DeferredResumeOutboxSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, {
    observedTopUpdatedAt: CURSOR_AT_A,
    observedIdsAtTopUpdatedAt: [DEAD_UNDER_A],
    deadLetteredIds: [DEAD_UNDER_A],
  });
  let computeTargetId = TARGET_A;
  const sent: string[][] = [];
  const service = makeService(
    () => source,
    () => computeTargetId,
    (ids) => sent.push(ids)
  );

  service.start();
  await source.readCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseRead.resolve([]);
  await service.whenSessionSyncSettled();

  service.refresh();
  await service.whenSessionSyncSettled();

  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "account A's abandoned rows must not be carried into account B's dead-letter set"
  );
  assert.ok(
    sent.flat().includes(SESSION_UNDER_B),
    "and account B must walk its own corpus rather than resume from account A's watermark"
  );
  service.stop();
});

test("ISS-6067: a discarded resume read must abandon the pass it already seeded a cursor for", async () => {
  gatewayLog.clear();
  const source = new DeferredResumeOutboxSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, {
    observedTopUpdatedAt: CURSOR_AT_A,
    observedIdsAtTopUpdatedAt: [DEAD_UNDER_A],
    deadLetteredIds: [DEAD_UNDER_A],
  });
  let computeTargetId = TARGET_A;
  const sent: string[][] = [];
  const service = makeService(
    () => source,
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

test("ISS-6067: an unsuperseded resume read leaves the pass resuming at its own watermark", async () => {
  gatewayLog.clear();
  const source = new DeferredResumeOutboxSource([
    makeSyncedSession(SESSION_UNDER_B, UPDATED_AT),
  ]);
  source.seedSyncState(SOURCE_KEY_A, {
    observedTopUpdatedAt: CURSOR_AT_A,
    observedIdsAtTopUpdatedAt: [DEAD_UNDER_A],
    deadLetteredIds: [DEAD_UNDER_A],
  });
  const sent: string[][] = [];
  const service = makeService(
    () => source,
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
