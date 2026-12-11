import assert from "node:assert/strict";
import { test } from "vitest";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  flushAgentSessionSync,
  makeServiceWithIdentity,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const TARGET = "target-iss-6031-reconcile";
const SOURCE_KEY = buildAgentSessionSyncSourceKey(TARGET);
const STRANDED = "stranded-pending-row";
const NEIGHBOR = "neighbor";
const WITHHELD = "withheld-idle-row";

async function drain(
  service: ReturnType<typeof makeServiceWithIdentity>,
  ticks: number
): Promise<void> {
  service.start();
  await flushAgentSessionSync();
  for (let i = 1; i < ticks; i += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
}

test("ISS-6031: a pending outbox row no queue is tracking is reconciled back onto the backfill lane and sent", async () => {
  gatewayLog.clear();
  const source = new FakeSyncSource([
    makeSyncedSession(STRANDED, "2026-08-12T03:29:06.102Z"),
  ]);
  source.seedOutbox(SOURCE_KEY, STRANDED);
  source.seedSyncState(SOURCE_KEY, {
    observedTopUpdatedAt: "2026-08-12T03:38:25.995Z",
    observedIdsAtTopUpdatedAt: [],
  });

  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(batch.sessions.map((s) => s.externalSessionId));
      return Promise.resolve({ accepted: true as const });
    },
    TARGET
  );
  await drain(service, 4);
  service.stop();

  assert.ok(
    sent.flat().includes(STRANDED),
    "the stranded pending row is eventually selected and sent"
  );
  const outbox = [...source.outbox.values()].find(
    (row) => row.sourceKey === SOURCE_KEY && row.id === STRANDED
  );
  assert.equal(
    outbox,
    undefined,
    "its durable row is cleared on the verified ack, so the backlog reaches zero"
  );
});

test("ISS-6031: a permanently-stuck row keeps the rest of the queue draining AND stays reachable", async () => {
  gatewayLog.clear();
  class PartiallyUnreadableSource extends FakeSyncSource {
    override loadSyncedSessions(ids: string[]) {
      const readable = ids.filter((id) => id !== STRANDED);
      return super.loadSyncedSessions(readable);
    }
  }
  const source = new PartiallyUnreadableSource([
    makeSyncedSession(STRANDED, "2026-08-12T03:29:06.102Z"),
    makeSyncedSession(NEIGHBOR, "2026-08-12T03:30:00.000Z"),
  ]);
  source.seedOutbox(SOURCE_KEY, STRANDED);

  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(batch.sessions.map((s) => s.externalSessionId));
      return Promise.resolve({ accepted: true as const });
    },
    TARGET
  );
  await drain(service, 6);
  const progress = service.getSyncProgress();
  service.stop();

  assert.ok(
    sent.flat().includes(NEIGHBOR),
    "a row that cannot be read must not block the rest of the queue"
  );
  const stuckOutbox = [...source.outbox.values()].find(
    (row) => row.sourceKey === SOURCE_KEY && row.id === STRANDED
  );
  assert.equal(
    stuckOutbox?.status,
    "pending",
    "the unreadable row is still owed — not dead-lettered, not silently gone"
  );
  assert.equal(
    progress.deadLetteredSessions,
    0,
    "nothing is disposed of on an unproven absence"
  );
  assert.ok(
    source.findExistingSessionIdCalls.length > 0,
    "the lane keeps probing the stuck row rather than forgetting it"
  );
});

test("ISS-7246: the reconciliation re-arms owed rows only — a withheld row stays out of the queues", async () => {
  gatewayLog.clear();
  const source = new FakeSyncSource([
    makeSyncedSession(STRANDED, "2026-08-12T03:29:06.102Z"),
    makeSyncedSession(WITHHELD, "2026-08-12T03:29:07.102Z"),
  ]);
  source.seedOutbox(SOURCE_KEY, STRANDED);
  source.seedOutbox(SOURCE_KEY, WITHHELD, OutboxStatus.Withheld);
  source.seedSyncState(SOURCE_KEY, {
    observedTopUpdatedAt: "2026-08-12T03:38:25.995Z",
    observedIdsAtTopUpdatedAt: [],
  });

  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(batch.sessions.map((s) => s.externalSessionId));
      return Promise.resolve({ accepted: true as const });
    },
    TARGET
  );
  await drain(service, 6);
  service.stop();

  assert.ok(
    sent.flat().includes(STRANDED),
    "the owed row is still reconciled back onto the lane"
  );
  assert.ok(
    !sent.flat().includes(WITHHELD),
    "the withheld row is never re-armed — nothing owes it"
  );
  assert.equal(
    [...source.outbox.values()].find(
      (row) => row.sourceKey === SOURCE_KEY && row.id === WITHHELD
    )?.status,
    OutboxStatus.Withheld,
    "and it is still recorded, not dropped"
  );
});
