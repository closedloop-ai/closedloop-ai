import assert from "node:assert/strict";
import { test } from "vitest";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  flushAgentSessionSync,
  makeServiceWithIdentity,
  settleSelfContinuedDrain,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

test("getSyncProgress reflects a draining first-connect backfill, then settles to caught up", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("session-1", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("session-2", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("session-3", "2026-06-08T12:03:00.000Z"),
    makeSyncedSession("session-4", "2026-06-08T12:04:00.000Z"),
  ]);
  const service = makeServiceWithIdentity(
    source,
    async () => ({ accepted: true }),
    "target-progress"
  );

  assert.equal(service.getSyncProgress().caughtUp, false);
  assert.equal(service.getSyncProgress().identified, true);

  service.start();
  await settleSelfContinuedDrain(service);

  assert.deepEqual(service.getSyncProgress(), {
    identified: true,
    pendingBackfillSessions: 0,
    pendingIncrementalSessions: 0,
    readyBackfillSessions: 0,
    readyIncrementalSessions: 0,
    deliveredSessions: 4,
    inFlightTotalSessions: 4,
    sendingSessions: 0,
    backfilling: false,
    caughtUp: true,
    deadLetteredSessions: 0,
    deadLetteredComponents: 0,
    startupCatchUp: { totalSessions: 4, deliveredSessions: 4, complete: true },
  });
  service.stop();
});

test("getSyncProgress reports caught up for an empty local store after the first pass", async () => {
  const source = new FakeSyncSource([]);
  const service = makeServiceWithIdentity(
    source,
    async () => ({ accepted: true }),
    "target-empty"
  );

  assert.equal(service.getSyncProgress().caughtUp, false);

  service.start();
  await flushAgentSessionSync();

  assert.deepEqual(service.getSyncProgress(), {
    identified: true,
    pendingBackfillSessions: 0,
    pendingIncrementalSessions: 0,
    readyBackfillSessions: 0,
    readyIncrementalSessions: 0,
    deliveredSessions: 0,
    inFlightTotalSessions: 0,
    sendingSessions: 0,
    backfilling: false,
    caughtUp: true,
    deadLetteredSessions: 0,
    deadLetteredComponents: 0,
    startupCatchUp: { totalSessions: 0, deliveredSessions: 0, complete: true },
  });
  service.stop();
});

test("getSyncProgress never leaks a caught-up state across a compute-target switch", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("session-1", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("session-2", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("session-3", "2026-06-08T12:03:00.000Z"),
    makeSyncedSession("session-4", "2026-06-08T12:04:00.000Z"),
  ]);
  let currentTarget = "target-A";
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => currentTarget,
    sendBatch: async () => ({ accepted: true }),
  });

  try {
    service.start();
    await settleSelfContinuedDrain(service);
    assert.equal(service.getSyncProgress().caughtUp, true);
    const walksAfterAccountA = source.listAllCursorCallCount;

    currentTarget = "target-B";
    assert.equal(
      service.getSyncProgress().caughtUp,
      false,
      "account A's caught-up must never carry across a compute-target switch"
    );

    service.refresh();
    await settleSelfContinuedDrain(service);
    assert.ok(
      source.listAllCursorCallCount > walksAfterAccountA,
      "the switched-to identity restarts a full corpus walk instead of resuming account A's cursor"
    );
  } finally {
    service.stop();
  }
});

test("getSyncProgress settles to caught up on a resumed persisted cursor (already-synced restart)", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("old", "2026-06-08T12:00:00.000Z"),
    makeSyncedSession("top", "2026-06-08T12:05:00.000Z"),
  ]);
  const key = buildAgentSessionSyncSourceKey("target-resumed");
  source.seedSyncState(key, {
    observedTopUpdatedAt: "2026-06-08T12:05:00.000Z",
    observedIdsAtTopUpdatedAt: ["top"],
  });
  const service = makeServiceWithIdentity(
    source,
    async () => ({ accepted: true }),
    "target-resumed"
  );

  service.start();
  await flushAgentSessionSync();

  const progress = service.getSyncProgress();
  assert.equal(progress.caughtUp, true);
  assert.equal(progress.backfilling, false);
  assert.equal(progress.pendingBackfillSessions, 0);
  service.stop();
});

test("getSyncProgress reports the batch on the wire as sendingSessions, not the ready set", async () => {
  const sessions = Array.from({ length: 40 }, (_, index) =>
    makeSyncedSession(
      `session-${index}`,
      `2026-06-08T12:${String(index).padStart(2, "0")}:00.000Z`
    )
  );
  const source = new FakeSyncSource(sessions);
  const seenWhileSending: {
    sending: number | null;
    ready: number | null;
    batch: number;
  }[] = [];
  let service: AgentSessionSyncService | null = null;
  service = makeServiceWithIdentity(
    source,
    (batch) => {
      const progress = service?.getSyncProgress();
      seenWhileSending.push({
        sending: progress?.sendingSessions ?? null,
        ready: progress?.readyBackfillSessions ?? null,
        batch: new Set(batch.sessions.map((s) => s.externalSessionId)).size,
      });
      return Promise.resolve({ accepted: true });
    },
    "target-sending"
  );

  assert.equal(service.getSyncProgress().sendingSessions, null);

  try {
    service.start();
    await settleSelfContinuedDrain(service);

    const first = seenWhileSending[0];
    assert.ok(first, "the drain sent at least one batch");
    assert.equal(first.ready, 40);
    assert.equal(first.sending, first.batch);
    assert.ok(first.batch < 40, "one capped batch, not the whole ready set");
    for (const seen of seenWhileSending) {
      assert.equal(seen.sending, seen.batch);
    }
    assert.equal(service.getSyncProgress().caughtUp, true);
    assert.equal(service.getSyncProgress().sendingSessions, 0);
  } finally {
    service.stop();
  }
});

test("getSyncProgress clears sendingSessions when a send throws", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("session-1", "2026-06-08T12:01:00.000Z"),
  ]);
  const service = makeServiceWithIdentity(
    source,
    () => Promise.reject(new Error("socket hang up")),
    "target-throw"
  );
  try {
    service.start();
    await flushAgentSessionSync();
    await service.whenSessionSyncSettled();
    const progress = service.getSyncProgress();
    assert.equal(progress.pendingBackfillSessions, 1);
    assert.equal(progress.sendingSessions, 0);
  } finally {
    service.stop();
  }
});
