import assert from "node:assert/strict";
import { afterEach, test } from "vitest";
import type { AgentSessionSyncBatch } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { createSyncPassIdentityGuard } from "../src/main/agent-sync/agent-session-sync-pass-identity.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type {
  AgentSessionOutboxEntry,
  AgentSessionSyncSource,
  PersistedSyncState,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import type { OutboxClearResult } from "../src/main/agent-sync/outbox-clear-result.js";
import type { DesktopAgentSessionsAck } from "../src/main/cloud/cloud-protocol.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  awaitEvent,
  awaitStaleContinuation,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const TARGET_A = "target-iss-8116-account-a";
const TARGET_B = "target-iss-8116-account-b";
const SOURCE_KEY_A = buildAgentSessionSyncSourceKey(TARGET_A);
const SESSION_ONE = "session-iss-8116-one";
const SESSION_TWO = "session-iss-8116-two";
const UPDATED_AT_ONE = "2026-08-20T10:00:00.000Z";
const UPDATED_AT_TWO = "2026-08-20T11:00:00.000Z";
const CURSOR_AT_A = "2026-08-20T09:00:00.000Z";
const OVERSIZED_PAYLOAD_BYTES = 512 * 1024;

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

type CursorRow = { id: string; updated_at: string };
type UpdateCursorRow = CursorRow & { created_at: string | null };

class DeferredBackfillEnumerationSource extends FakeSyncSource {
  readonly enumerationCalled = deferred<void>();
  readonly releaseEnumeration = deferred<CursorRow[]>();
  enumerationCount = 0;

  override listAllSessionCursorRows(): CursorRow[] | Promise<CursorRow[]> {
    this.enumerationCount += 1;
    if (this.enumerationCount > 1) {
      return [];
    }
    this.enumerationCalled.resolve();
    return this.releaseEnumeration.promise;
  }
}

class DeferredIncrementalReadSource extends FakeSyncSource {
  readonly readCalled = deferred<void>();
  readonly releaseRead = deferred<UpdateCursorRow[]>();
  incrementalReadCount = 0;

  override listUpdatedSessionCursorRows(
    _sinceUpdatedAt: string,
    _observedTopIds: readonly string[]
  ): UpdateCursorRow[] | Promise<UpdateCursorRow[]> {
    this.incrementalReadCount += 1;
    if (this.incrementalReadCount > 1) {
      return [];
    }
    this.readCalled.resolve();
    return this.releaseRead.promise;
  }
}

class DeferredProbeSource extends FakeSyncSource {
  readonly probeCalled = deferred<void>();
  readonly releaseProbe = deferred<string[]>();
  probeCount = 0;

  override findExistingSessionIds(ids: string[]): string[] | Promise<string[]> {
    this.probeCount += 1;
    if (this.probeCount > 1) {
      return super.findExistingSessionIds(ids);
    }
    this.findExistingSessionIdCalls.push(ids);
    this.probeCalled.resolve();
    return this.releaseProbe.promise;
  }
}

class DeferredResumeOutboxSource extends FakeSyncSource {
  readonly readCalled = deferred<void>();
  readonly rereadCalled = deferred<void>();
  readonly releaseRead = deferred<string[]>();
  outboxReadCount = 0;

  override loadPendingOutboxIds(
    _sourceKey: string
  ): string[] | Promise<string[]> {
    this.outboxReadCount += 1;
    if (this.outboxReadCount > 1) {
      this.rereadCalled.resolve();
      return [];
    }
    this.readCalled.resolve();
    return this.releaseRead.promise;
  }
}

class DeferredOutboxClearSource extends FakeSyncSource {
  readonly clearCalled = deferred<void>();
  readonly releaseClear = deferred<OutboxClearResult | undefined>();
  clearCount = 0;

  override async clearOutboxEntries(
    sourceKey: string,
    ids: string[]
  ): Promise<OutboxClearResult | undefined> {
    this.clearCount += 1;
    const result = await super.clearOutboxEntries(sourceKey, ids);
    if (this.clearCount > 1) {
      return result;
    }
    this.clearCalled.resolve();
    return await this.releaseClear.promise;
  }
}

class DeferredOutboxSeedSource extends FakeSyncSource {
  readonly seedCalled = deferred<void>();
  readonly seedResumed = deferred<void>();
  readonly releaseSeed = deferred<void>();
  seedCount = 0;

  override async enqueueOutboxEntries(
    sourceKey: string,
    entries: AgentSessionOutboxEntry[]
  ): Promise<void> {
    this.seedCount += 1;
    await super.enqueueOutboxEntries(sourceKey, entries);
    if (this.seedCount > 1) {
      return;
    }
    this.seedCalled.resolve();
    await this.releaseSeed.promise;
    this.seedResumed.resolve();
  }
}

class DeferredOversizeScanSource extends FakeSyncSource {
  readonly scanCalled = deferred<void>();
  readonly releaseScan = deferred<{ id: string; payloadBytes: number }[]>();
  scanCount = 0;

  override findLocallyOversizedSessions(
    ids: string[],
    maxBytes: number
  ):
    | { id: string; payloadBytes: number }[]
    | Promise<{ id: string; payloadBytes: number }[]> {
    this.scanCount += 1;
    if (this.scanCount > 1) {
      return super.findLocallyOversizedSessions(ids, maxBytes);
    }
    this.scanCalled.resolve();
    return this.releaseScan.promise;
  }
}

class DeferredCursorLoadSource extends FakeSyncSource {
  readonly loadCalled = deferred<void>();
  readonly loadResumed = deferred<void>();
  readonly releaseLoad = deferred<PersistedSyncState | null>();
  loadCount = 0;

  override async loadSyncState(
    sourceKey: string
  ): Promise<PersistedSyncState | null> {
    this.loadCount += 1;
    if (this.loadCount > 1) {
      return await super.loadSyncState(sourceKey);
    }
    this.loadCalled.resolve();
    const state = await this.releaseLoad.promise;
    this.loadResumed.resolve();
    return state;
  }
}

let serviceUnderTest: AgentSessionSyncService | null = null;

afterEach(() => {
  serviceUnderTest?.stop();
  serviceUnderTest = null;
});

function makeService(
  source: AgentSessionSyncSource,
  readComputeTargetId: () => string,
  sendBatch: (batch: AgentSessionSyncBatch) => Promise<DesktopAgentSessionsAck>
): AgentSessionSyncService {
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: readComputeTargetId,
    sendBatch,
  });
  serviceUnderTest = service;
  return service;
}

function bothCursorRows(): CursorRow[] {
  return [
    { id: SESSION_TWO, updated_at: UPDATED_AT_TWO },
    { id: SESSION_ONE, updated_at: UPDATED_AT_ONE },
  ];
}

function outboxIdsUnder(
  source: Pick<FakeSyncSource, "outbox">,
  sourceKey: string
): string[] {
  return [...source.outbox.values()]
    .filter((entry) => entry.sourceKey === sourceKey)
    .map((entry) => entry.id)
    .sort();
}

test("ISS-8116: a backfill enumeration that resolves after a target switch queues nothing", async () => {
  gatewayLog.clear();
  const source = new DeferredBackfillEnumerationSource([
    makeSyncedSession(SESSION_ONE, UPDATED_AT_ONE),
    makeSyncedSession(SESSION_TWO, UPDATED_AT_TWO),
  ]);
  let computeTargetId = TARGET_A;
  const service = makeService(
    source,
    () => computeTargetId,
    () => never<DesktopAgentSessionsAck>()
  );
  service.start();
  await source.enumerationCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseEnumeration.resolve(bothCursorRows());
  await service.whenSessionSyncSettled();

  assert.equal(
    service.getSyncProgress().pendingBackfillSessions,
    0,
    "a corpus enumerated under account A must not be queued after the switch to B"
  );
  assert.deepEqual(
    outboxIdsUnder(source, SOURCE_KEY_A),
    [],
    "and must not durably seed account A's outbox partition"
  );
});

test("ISS-8116: an incremental cursor read that resolves after a target switch enqueues nothing", async () => {
  gatewayLog.clear();
  const source = new DeferredIncrementalReadSource([
    makeSyncedSession(SESSION_ONE, UPDATED_AT_ONE),
  ]);
  source.seedSyncState(SOURCE_KEY_A, {
    observedTopUpdatedAt: CURSOR_AT_A,
    observedIdsAtTopUpdatedAt: [],
  });
  let computeTargetId = TARGET_A;
  const service = makeService(
    source,
    () => computeTargetId,
    () => never<DesktopAgentSessionsAck>()
  );
  service.start();
  await source.readCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseRead.resolve([
    { id: SESSION_ONE, updated_at: UPDATED_AT_ONE, created_at: null },
  ]);
  await service.whenSessionSyncSettled();

  assert.equal(
    service.getSyncProgress().pendingIncrementalSessions,
    0,
    "rows selected under account A's watermark must not reach account B's lane"
  );
  assert.deepEqual(
    outboxIdsUnder(source, SOURCE_KEY_A),
    [],
    "and the durable incremental enqueue must not land either"
  );
});

test("ISS-8116: a presence probe that resolves after a target switch dead-letters nothing", async () => {
  gatewayLog.clear();
  const source = new DeferredProbeSource([
    makeSyncedSession(SESSION_ONE, UPDATED_AT_ONE),
  ]);
  source.seedOutbox(SOURCE_KEY_A, SESSION_ONE);
  let computeTargetId = TARGET_A;
  const service = makeService(
    source,
    () => computeTargetId,
    () => never<DesktopAgentSessionsAck>()
  );
  service.start();
  source.deleteSession(SESSION_ONE);
  await source.probeCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseProbe.resolve([]);
  await service.whenSessionSyncSettled();

  const row = [...source.outbox.values()].find(
    (entry) => entry.sourceKey === SOURCE_KEY_A && entry.id === SESSION_ONE
  );
  assert.equal(
    row?.status,
    OutboxStatus.Pending,
    "an absence proven under account A must not dead-letter its durable row once B is the live target"
  );
});

test("ISS-8116: an ack that lands after a target switch does not clear the old partition", async () => {
  gatewayLog.clear();
  const source = new FakeSyncSource([
    makeSyncedSession(SESSION_ONE, UPDATED_AT_ONE),
  ]);
  source.seedOutbox(SOURCE_KEY_A, SESSION_ONE);
  let computeTargetId = TARGET_A;
  const sendCalled = deferred<void>();
  const releaseSend = deferred<DesktopAgentSessionsAck>();
  let sendCount = 0;
  const service = makeService(
    source,
    () => computeTargetId,
    () => {
      sendCount += 1;
      if (sendCount > 1) {
        return never<DesktopAgentSessionsAck>();
      }
      sendCalled.resolve();
      return releaseSend.promise;
    }
  );
  service.start();
  await sendCalled.promise;
  computeTargetId = TARGET_B;
  releaseSend.resolve({ accepted: true });
  await service.whenSessionSyncSettled();

  const row = [...source.outbox.values()].find(
    (entry) => entry.sourceKey === SOURCE_KEY_A && entry.id === SESSION_ONE
  );
  assert.equal(
    row?.status,
    OutboxStatus.Pending,
    "an ack for account A's batch must not clear its row once B is the live target"
  );
});

test("ISS-8116: a hydration whose identity moved abandons the pass and re-arms", async () => {
  gatewayLog.clear();
  const source = new DeferredResumeOutboxSource([
    makeSyncedSession(SESSION_ONE, UPDATED_AT_ONE),
  ]);
  source.seedOutbox(SOURCE_KEY_A, SESSION_ONE);
  let computeTargetId = TARGET_A;
  const service = makeService(
    source,
    () => computeTargetId,
    () => never<DesktopAgentSessionsAck>()
  );
  service.start();
  await source.readCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseRead.resolve([SESSION_ONE]);
  await service.whenSessionSyncSettled();

  assert.equal(
    source.listAllCursorCallCount,
    0,
    "the pass must ABORT after a superseded hydration, not fall through to the enumeration that repopulates the watermark under no identity"
  );

  service.refresh();
  await awaitEvent(
    source.rereadCalled.promise,
    "the resume outbox read to be re-issued on a later pass"
  );
  assert.ok(
    source.outboxReadCount >= 2,
    "and the identity must be re-read on a later pass rather than wedged as hydrated"
  );
});

test("ISS-8116: the pass guard reads the live key, and only the state half consults readiness", () => {
  let liveSourceKey: string | null = SOURCE_KEY_A;
  let ready = true;
  const guard = createSyncPassIdentityGuard({
    isActivePass: () => true,
    shouldRun: () => ready,
    readLiveSourceKey: () => liveSourceKey,
  });

  assert.equal(guard.capturedSourceKey, SOURCE_KEY_A);
  assert.equal(guard.isCurrentSourceIdentity(), true);
  assert.equal(guard.isCurrentSourceState(), true);

  ready = false;
  assert.equal(
    guard.isCurrentSourceIdentity(),
    true,
    "a readiness drop is not an identity change — the ack fold still runs"
  );
  assert.equal(
    guard.isCurrentSourceState(),
    false,
    "but the pass-wide guard does stand down on it"
  );

  ready = true;
  liveSourceKey = buildAgentSessionSyncSourceKey(TARGET_B);
  assert.equal(
    guard.isCurrentSourceIdentity(),
    false,
    "an identity move is caught with the generation untouched"
  );
  assert.equal(guard.isCurrentSourceState(), false);
});

test("ISS-8116: an identity arriving mid-pass is a change, not a no-op", () => {
  let liveSourceKey: string | null = null;
  const guard = createSyncPassIdentityGuard({
    isActivePass: () => true,
    shouldRun: () => true,
    readLiveSourceKey: () => liveSourceKey,
  });

  assert.equal(guard.isCurrentSourceState(), true);
  liveSourceKey = SOURCE_KEY_A;
  assert.equal(
    guard.isCurrentSourceState(),
    false,
    "state seeded while no identity was attached is state the arriving identity would inherit"
  );
});

test("ISS-8116: an ack whose durable clear resolves after a target switch advances no cursor", async () => {
  gatewayLog.clear();
  const source = new DeferredOutboxClearSource([
    makeSyncedSession(SESSION_ONE, UPDATED_AT_ONE),
  ]);
  source.seedSyncState(SOURCE_KEY_A, {
    observedTopUpdatedAt: CURSOR_AT_A,
    observedIdsAtTopUpdatedAt: [],
  });
  let computeTargetId = TARGET_A;
  let sendCount = 0;
  const service = makeService(
    source,
    () => computeTargetId,
    () => {
      sendCount += 1;
      return sendCount > 1
        ? never<DesktopAgentSessionsAck>()
        : Promise.resolve({ accepted: true });
    }
  );
  service.start();
  await source.clearCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseClear.resolve({ deletedRowCount: 1 });
  await service.whenSessionSyncSettled();

  assert.deepEqual(
    source.advanceCalls.filter((call) => call.sourceKey === SOURCE_KEY_A),
    [],
    "an ack folded after the switch must not advance account A's durable cursor"
  );
});

test("ISS-8116: a seed that resolves after stop()/start() under a new identity persists no cursor for the old one", async () => {
  gatewayLog.clear();
  const source = new DeferredOutboxSeedSource([
    makeSyncedSession(SESSION_ONE, UPDATED_AT_ONE),
    makeSyncedSession(SESSION_TWO, UPDATED_AT_TWO),
  ]);
  let computeTargetId = TARGET_A;
  const service = makeService(
    source,
    () => computeTargetId,
    () => Promise.resolve({ accepted: true })
  );
  service.start();
  await source.seedCalled.promise;
  service.stop();
  computeTargetId = TARGET_B;
  service.start();
  await service.whenSessionSyncSettled();
  source.releaseSeed.resolve();
  await awaitStaleContinuation(
    source.seedResumed.promise,
    "account A's parked outbox seed to resume"
  );

  assert.deepEqual(
    source.advanceCalls.filter((call) => call.sourceKey === SOURCE_KEY_A),
    [],
    "B's cursor state must never be persisted under A's captured source key"
  );
});

test("ISS-8116: an oversize scan that resolves after a target switch dead-letters nothing", async () => {
  gatewayLog.clear();
  const source = new DeferredOversizeScanSource([
    makeSyncedSession(SESSION_ONE, UPDATED_AT_ONE),
  ]);
  source.seedOutbox(SOURCE_KEY_A, SESSION_ONE);
  let computeTargetId = TARGET_A;
  const service = makeService(
    source,
    () => computeTargetId,
    () => never<DesktopAgentSessionsAck>()
  );
  service.start();
  await source.scanCalled.promise;
  computeTargetId = TARGET_B;
  source.releaseScan.resolve([
    { id: SESSION_ONE, payloadBytes: OVERSIZED_PAYLOAD_BYTES },
  ]);
  await service.whenSessionSyncSettled();

  const row = [...source.outbox.values()].find(
    (entry) => entry.sourceKey === SOURCE_KEY_A && entry.id === SESSION_ONE
  );
  assert.equal(
    row?.status,
    OutboxStatus.Pending,
    "an oversize proven under account A must not dead-letter its durable row once B is the live target"
  );
});

test("ISS-8116: a cursor load that resolves after stop()/start() seeds nothing into the new identity", async () => {
  gatewayLog.clear();
  const source = new DeferredCursorLoadSource([
    makeSyncedSession(SESSION_ONE, UPDATED_AT_ONE),
  ]);
  let computeTargetId = TARGET_A;
  const service = makeService(
    source,
    () => computeTargetId,
    () => Promise.resolve({ accepted: true })
  );
  service.start();
  await source.loadCalled.promise;
  service.stop();
  computeTargetId = TARGET_B;
  service.start();
  await service.whenSessionSyncSettled();
  source.releaseLoad.resolve({
    observedTopUpdatedAt: CURSOR_AT_A,
    observedIdsAtTopUpdatedAt: [],
    deadLetteredIds: [SESSION_TWO],
  });
  await awaitStaleContinuation(
    source.loadResumed.promise,
    "account A's parked cursor load to resume"
  );

  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "account A's dead-letter set must not be seeded into account B's live lane"
  );
  assert.notEqual(
    service.getSyncProgress().readyIncrementalSessions,
    null,
    "and a discarded hydration must not stamp A's marker over B's — the counts go null the moment the live key and the hydrated one disagree"
  );
});
