import assert from "node:assert/strict";
import { test } from "vitest";
import type { AgentSessionSyncTransportPayload } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import {
  buildAgentSessionSyncSourceKey,
  type PersistedSyncState,
  type SessionOutboxEngineState,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { OutboxResumeOutcome } from "../src/main/agent-sync/session-outbox-engine-state.js";
import { SessionResumeHealth } from "../src/main/agent-sync/session-resume-health.js";
import type { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import {
  classifyLaneDrainState,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
} from "../src/shared/sync-burndown-contract.js";
import { settle } from "./agent-session-sync-service-fixture.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const TARGET_A = "resume-blocked-target-a";
const TARGET_B = "resume-blocked-target-b";
const SOURCE_KEY_A = buildAgentSessionSyncSourceKey(TARGET_A);
const SETTLED_ID = "already-uploaded";
const TOP_UPDATED_AT = "2026-07-20T00:00:00.000Z";

class ScriptedSource extends FakeSyncSource {
  retryStateReads = 0;
  pendingIdsReads = 0;
  syncStateReads = 0;
  failingRetryStateReads = 0;
  failingPendingIdsReads = 0;
  failingSyncStateReads = 0;
  beforeSyncStateLoad: () => void = () => undefined;
  beforePendingIdsLoad: () => void = () => undefined;
  beforeRetryStateLoad: () => void = () => undefined;

  override loadSyncState(
    sourceKey: string
  ): PersistedSyncState | null | Promise<PersistedSyncState | null> {
    this.syncStateReads += 1;
    this.beforeSyncStateLoad();
    if (this.syncStateReads <= this.failingSyncStateReads) {
      throw new Error("no such table: sync_state");
    }
    return super.loadSyncState(sourceKey);
  }

  override loadPendingOutboxIds(
    sourceKey: string
  ): string[] | Promise<string[]> {
    this.pendingIdsReads += 1;
    this.beforePendingIdsLoad();
    if (this.pendingIdsReads <= this.failingPendingIdsReads) {
      throw new Error("database is locked");
    }
    return super.loadPendingOutboxIds(sourceKey);
  }

  override loadPendingSessionOutboxEngineState(
    sourceKey: string
  ): SessionOutboxEngineState[] | Promise<SessionOutboxEngineState[]> {
    this.retryStateReads += 1;
    this.beforeRetryStateLoad();
    if (this.retryStateReads <= this.failingRetryStateReads) {
      throw new Error("no such column: lane_stalled_since");
    }
    return super.loadPendingSessionOutboxEngineState(sourceKey);
  }
}

function caughtUpSource(): ScriptedSource {
  const source = new ScriptedSource([
    makeSyncedSession(SETTLED_ID, TOP_UPDATED_AT),
  ]);
  source.advanceSyncState(SOURCE_KEY_A, {
    observedTopUpdatedAt: TOP_UPDATED_AT,
    observedIdsAtTopUpdatedAt: [SETTLED_ID],
    deadLetteredIds: [],
  });
  return source;
}

function caughtUpLaneState(health: SessionResumeHealth): SyncLaneDrainState {
  return classifyLaneDrainState({
    started: true,
    gateOpen: true,
    resumeBlocked: health.isResumeBlocked(),
    deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
    itemsRemaining: 0,
    deadLetteredCount: 0,
    unmeasuredRows: 0,
  });
}

function makeService(
  source: FakeSyncSource,
  readComputeTarget: () => string | null,
  health: SessionResumeHealth,
  observed: OutboxResumeOutcome[]
): AgentSessionSyncService {
  const sendBatch = (
    _batch: AgentSessionSyncTransportPayload
  ): Promise<
    | { accepted: true }
    | { accepted: false; reason: DesktopAgentSessionsAckReason }
  > => Promise.resolve({ accepted: true });
  return new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: readComputeTarget,
    sendBatch,
    onResumeOutcome: (outcome) => {
      observed.push(outcome);
      health.record(outcome);
    },
  });
}

test("identity supersede: a COMPUTE-TARGET SWITCH mid-hydration must not report the lane blocked", async () => {
  const health = new SessionResumeHealth();
  const observed: OutboxResumeOutcome[] = [];
  const source = caughtUpSource();
  let target = TARGET_A;
  const service = makeService(source, () => target, health, observed);
  source.beforePendingIdsLoad = () => {
    target = TARGET_B;
  };

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.deepEqual(
    observed,
    [OutboxResumeOutcome.Discarded],
    "the hydration was superseded and said so — the tee ran, and reported a race"
  );
  assert.equal(
    health.isResumeBlocked(),
    false,
    "an account switch is not a durable read failing, and must not latch"
  );
  assert.equal(
    caughtUpLaneState(health),
    SyncLaneDrainState.Drained,
    "and the lane still classifies exactly as it did before this ticket"
  );
  service.stop();
});

test("identity supersede: a stop() mid-hydration must not report the lane blocked", async () => {
  const health = new SessionResumeHealth();
  const observed: OutboxResumeOutcome[] = [];
  const source = caughtUpSource();
  const service = makeService(source, () => TARGET_A, health, observed);
  source.beforeSyncStateLoad = () => {
    service.stop();
  };

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.deepEqual(
    observed,
    [OutboxResumeOutcome.Discarded],
    "the post-loadSyncState discard reported a race, not a fault"
  );
  assert.equal(
    health.isResumeBlocked(),
    false,
    "a stopped lane is not a failing lane"
  );
  assert.equal(
    caughtUpLaneState(health),
    SyncLaneDrainState.Drained,
    "and the lane still classifies exactly as it did before this ticket"
  );
  service.stop();
});

test("identity supersede: a stop() during the RETRY-BUDGET read must not report the lane blocked", async () => {
  const health = new SessionResumeHealth();
  const observed: OutboxResumeOutcome[] = [];
  const source = caughtUpSource();
  const service = makeService(source, () => TARGET_A, health, observed);
  source.beforeRetryStateLoad = () => {
    service.stop();
  };

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.ok(
    source.retryStateReads >= 1,
    "the budget read was actually reached"
  );
  assert.deepEqual(
    observed,
    [OutboxResumeOutcome.Discarded],
    "the arm shared with the two read faults reported a race"
  );
  assert.equal(
    health.isResumeBlocked(),
    false,
    "a budget read DISCARDED by a supersede is not a budget read that failed"
  );
  assert.equal(caughtUpLaneState(health), SyncLaneDrainState.Drained);
  service.stop();
});

test("a supersede that RACES a thrown pending-ids read reports a race, not a fault", async () => {
  const health = new SessionResumeHealth();
  const observed: OutboxResumeOutcome[] = [];
  const source = caughtUpSource();
  source.failingPendingIdsReads = 1;
  let target = TARGET_A;
  const service = makeService(source, () => target, health, observed);
  source.beforePendingIdsLoad = () => {
    target = TARGET_B;
  };

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.equal(source.pendingIdsReads, 1, "the read ran, and it threw");
  assert.deepEqual(
    observed,
    [OutboxResumeOutcome.Discarded],
    "the identity had already moved, so the throw is a race"
  );
  assert.equal(
    health.isResumeBlocked(),
    false,
    "and no fault is latched against the identity the user just switched to"
  );
  assert.equal(caughtUpLaneState(health), SyncLaneDrainState.Drained);
  service.stop();
});

test("a supersede that RACES a thrown budget read reports a race, not a fault", async () => {
  const health = new SessionResumeHealth();
  const observed: OutboxResumeOutcome[] = [];
  const source = caughtUpSource();
  source.failingRetryStateReads = 1;
  const service = makeService(source, () => TARGET_A, health, observed);
  source.beforeRetryStateLoad = () => {
    service.stop();
  };

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.equal(source.retryStateReads, 1, "the budget read ran, and it threw");
  assert.deepEqual(
    observed,
    [OutboxResumeOutcome.Discarded],
    "a stop() that races the throw is the supersede, not the fault"
  );
  assert.equal(health.isResumeBlocked(), false);
  assert.equal(caughtUpLaneState(health), SyncLaneDrainState.Drained);
  service.stop();
});

test("a THROWING budget read reports the caught-up lane as remaining_unknown, not drained", async () => {
  const health = new SessionResumeHealth();
  const observed: OutboxResumeOutcome[] = [];
  const source = caughtUpSource();
  source.failingRetryStateReads = 1;
  const service = makeService(source, () => TARGET_A, health, observed);

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.deepEqual(
    observed,
    [OutboxResumeOutcome.ReadFailed],
    "the same tee that reports a race on a supersede reports a FAULT here"
  );
  assert.equal(
    health.isResumeBlocked(),
    true,
    "a durable read that did not happen is a fault, and the lane is wedged on it"
  );
  assert.equal(
    caughtUpLaneState(health),
    SyncLaneDrainState.RemainingUnknown,
    "the burn-down can no longer report this device as fully synced"
  );
  service.stop();
});

test("a THROWING pending-ids read reports the caught-up lane as remaining_unknown too", async () => {
  const health = new SessionResumeHealth();
  const observed: OutboxResumeOutcome[] = [];
  const source = caughtUpSource();
  source.failingPendingIdsReads = 1;
  const service = makeService(source, () => TARGET_A, health, observed);

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.equal(source.pendingIdsReads, 1, "the pending-ids read ran");
  assert.equal(
    source.retryStateReads,
    0,
    "and the pass stopped there — this is the prefix read failing, not the budget"
  );
  assert.deepEqual(observed, [OutboxResumeOutcome.ReadFailed]);
  assert.equal(
    health.isResumeBlocked(),
    true,
    "an un-acked prefix that was never re-enqueued is a fault, not an account switch"
  );
  assert.equal(
    caughtUpLaneState(health),
    SyncLaneDrainState.RemainingUnknown,
    "so this device cannot be reported as fully synced either"
  );
  service.stop();
});

test("a THROWING cursor read reports the caught-up lane as remaining_unknown", async () => {
  const health = new SessionResumeHealth();
  const observed: OutboxResumeOutcome[] = [];
  const source = caughtUpSource();
  source.failingSyncStateReads = 1;
  const service = makeService(source, () => TARGET_A, health, observed);

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.equal(source.syncStateReads, 1, "the cursor read ran, and it threw");
  assert.equal(
    source.pendingIdsReads,
    0,
    "and the pass ended there — this is the cursor read failing, not a later one"
  );
  assert.deepEqual(
    observed,
    [OutboxResumeOutcome.ReadFailed],
    "the throw is reported on its way past, not swallowed and not silent"
  );
  assert.equal(
    health.isResumeBlocked(),
    true,
    "a durable read that did not happen is a fault, whichever exit it took"
  );
  assert.equal(
    caughtUpLaneState(health),
    SyncLaneDrainState.RemainingUnknown,
    "so the burn-down can no longer report this device as fully synced"
  );
  service.stop();
});

test("a supersede that RACES a thrown cursor read reports a race, not a fault", async () => {
  const health = new SessionResumeHealth();
  const observed: OutboxResumeOutcome[] = [];
  const source = caughtUpSource();
  source.failingSyncStateReads = 1;
  const service = makeService(source, () => TARGET_A, health, observed);
  source.beforeSyncStateLoad = () => {
    service.stop();
  };

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.equal(source.syncStateReads, 1, "the cursor read ran, and it threw");
  assert.deepEqual(
    observed,
    [OutboxResumeOutcome.Discarded],
    "a stop() that races the throw is the supersede, not the fault"
  );
  assert.equal(health.isResumeBlocked(), false);
  assert.equal(caughtUpLaneState(health), SyncLaneDrainState.Drained);
  service.stop();
});

test("recovery: a healthy tick after a failed read returns the lane to drained", async () => {
  const health = new SessionResumeHealth();
  const observed: OutboxResumeOutcome[] = [];
  const source = caughtUpSource();
  source.failingRetryStateReads = 1;
  const service = makeService(source, () => TARGET_A, health, observed);

  service.start({ historicalBackfill: false });
  await settle(service);
  assert.equal(health.isResumeBlocked(), true, "the failing tick latched");

  service.refresh();
  await settle(service);

  assert.ok(
    source.retryStateReads >= 2,
    "the identity was re-armed and the budget read retried"
  );
  assert.deepEqual(
    observed,
    [OutboxResumeOutcome.ReadFailed, OutboxResumeOutcome.Seeded],
    "the fault, then the read that landed — and it is the second that clears"
  );
  assert.equal(
    health.isResumeBlocked(),
    false,
    "the read landed, so the lane is no longer blocked"
  );
  assert.equal(
    caughtUpLaneState(health),
    SyncLaneDrainState.Drained,
    "and a genuinely caught-up device reports caught up again"
  );
  service.stop();
});
