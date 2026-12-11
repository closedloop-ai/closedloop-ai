import assert from "node:assert/strict";
import { test } from "vitest";
import type {
  AgentSessionSyncBatch,
  AgentSessionSyncTransportPayload,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import {
  type AgentSessionSyncSource,
  buildAgentSessionSyncSourceKey,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import type { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "live-inject-target";
const SOURCE_KEY = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function defer<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

function makeAcceptingService(
  source: AgentSessionSyncSource,
  sent: AgentSessionSyncBatch[]
): { service: AgentSessionSyncService; nextSend: () => Promise<string[]> } {
  let pending = defer<string[]>();
  const sendBatch = (
    batch: AgentSessionSyncTransportPayload
  ): Promise<
    | { accepted: true }
    | { accepted: false; reason: DesktopAgentSessionsAckReason }
  > => {
    sent.push(batch);
    const ids = batch.sessions.map((session) => session.externalSessionId);
    const current = pending;
    pending = defer<string[]>();
    current.resolve(ids);
    return Promise.resolve({ accepted: true });
  };
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch,
  });
  return { service, nextSend: () => pending.promise };
}

function sentIds(sent: AgentSessionSyncBatch[]): string[] {
  return sent.flatMap((batch) =>
    batch.sessions.map((session) => session.externalSessionId)
  );
}

async function drainInitialBackfill(
  service: AgentSessionSyncService
): Promise<void> {
  service.start();
  await flush();
  service.refresh();
  await flush();
  service.refresh();
  await flush();
}

test("injectBackfillIds feeds an injected id into the live queue and drains it IN-SESSION (no restart)", async () => {
  const changed = makeSyncedSession("changed-1", "2026-07-20T00:00:00.000Z");
  const source = new FakeSyncSource([changed]);
  const sent: AgentSessionSyncBatch[] = [];
  const { service, nextSend } = makeAcceptingService(source, sent);

  await drainInitialBackfill(service);
  assert.deepEqual(sentIds(sent), ["changed-1"]);
  assert.equal(service.getSyncProgress().pendingBackfillSessions, 0);

  await source.enqueueOutboxEntries(SOURCE_KEY, [
    { externalSessionId: "changed-1", syncClass: "backfill" },
  ]);
  const injected = nextSend();
  service.injectBackfillIds(["changed-1"], SOURCE_KEY);

  assert.deepEqual(await injected, ["changed-1"]);
  assert.deepEqual(sentIds(sent), ["changed-1", "changed-1"]);
  service.stop();
});

test("injectBackfillIds REFUSES ids whose captured capturedSourceKey does not match the live+hydrated identity (A-enqueued/B-hydrated)", async () => {
  const changed = makeSyncedSession("changed-1", "2026-07-20T00:00:00.000Z");
  const source = new FakeSyncSource([changed]);
  const sent: AgentSessionSyncBatch[] = [];
  const { service } = makeAcceptingService(source, sent);

  await drainInitialBackfill(service);
  assert.deepEqual(sentIds(sent), ["changed-1"]);
  assert.equal(service.getSyncProgress().pendingBackfillSessions, 0);

  const otherSourceKey = buildAgentSessionSyncSourceKey("some-other-target-A");
  service.injectBackfillIds(["changed-1"], otherSourceKey);
  await flush();
  await flush();

  assert.equal(
    service.getSyncProgress().pendingBackfillSessions,
    0,
    "an id captured under a non-matching source key must not enter this lane"
  );
  assert.deepEqual(sentIds(sent), ["changed-1"]);
  service.stop();
});

test("injectBackfillIds RECOVERS an injected dead-lettered id (re-pend the durable outbox row + re-queue) instead of leaving it parked", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("changed-dl", "2026-07-20T00:00:00.000Z"),
    makeSyncedSession("blocker", "2026-07-20T00:00:01.000Z"),
  ]);
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: () => Promise.reject(new Error("withheld")),
  });

  source.seedSyncState(SOURCE_KEY, {
    observedTopUpdatedAt: "2026-07-20T00:00:01.000Z",
    observedIdsAtTopUpdatedAt: ["blocker"],
    deadLetteredIds: ["changed-dl"],
  });
  source.seedOutbox(SOURCE_KEY, "changed-dl", "dead_lettered");
  source.seedOutbox(SOURCE_KEY, "blocker", "pending");

  service.start();
  await flush();
  service.refresh();
  await flush();
  assert.equal(service.getSyncProgress().deadLetteredSessions, 1);
  assert.equal(
    source.outbox.get(`${SOURCE_KEY}\0changed-dl`)?.status,
    "dead_lettered"
  );

  await source.enqueueOutboxEntries(SOURCE_KEY, [
    { externalSessionId: "changed-dl", syncClass: "backfill" },
  ]);
  service.injectBackfillIds(["changed-dl"], SOURCE_KEY);

  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "the recovered id must no longer be a set-aside dead-letter"
  );
  assert.equal(
    source.outbox.get(`${SOURCE_KEY}\0changed-dl`)?.status,
    "pending",
    "the recovered dead-letter must be re-pended in the durable outbox"
  );
  service.stop();
});

test("injectBackfillIds is DEDUP-SAFE: an id already on the backfill queue is not double-queued", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("s1", "2026-07-20T00:00:01.000Z"),
    makeSyncedSession("s2", "2026-07-20T00:00:02.000Z"),
  ]);
  let sendCalls = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: () => {
      sendCalls += 1;
      return Promise.reject(new Error("withheld"));
    },
  });

  service.start();
  await flush();
  const queuedBefore = service.getSyncProgress().pendingBackfillSessions;
  assert.equal(queuedBefore, 2);

  service.injectBackfillIds(["s1"], SOURCE_KEY);
  await flush();
  assert.equal(
    service.getSyncProgress().pendingBackfillSessions,
    2,
    "re-injecting an already-queued id must not grow the backfill queue"
  );
  assert.ok(sendCalls > 0);
  service.stop();
});

test("HYDRATION-FIRST: injecting BEFORE the first hydration does not preempt the full-walk, and the id still drains via hydration", async () => {
  const session = makeSyncedSession("pending-1", "2026-07-20T00:00:00.000Z");
  const source = new FakeSyncSource([session]);
  source.seedSyncState(SOURCE_KEY, {
    observedTopUpdatedAt: "2026-07-20T00:00:00.000Z",
    observedIdsAtTopUpdatedAt: ["pending-1"],
  });
  await source.enqueueOutboxEntries(SOURCE_KEY, [
    { externalSessionId: "pending-1", syncClass: "backfill" },
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const { service, nextSend } = makeAcceptingService(source, sent);

  service.injectBackfillIds(["pending-1"], SOURCE_KEY);
  assert.equal(service.getSyncProgress().pendingBackfillSessions, 0);

  const drained = nextSend();
  service.start();
  await flush();
  service.refresh();
  await flush();

  assert.deepEqual(
    await drained,
    ["pending-1"],
    "the id drains exactly once via the outbox hydration path — not preempted, not stranded"
  );
  assert.deepEqual(
    sentIds(sent).filter((id) => id === "pending-1"),
    ["pending-1"]
  );
  service.stop();
});
