import assert from "node:assert/strict";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  flushAgentSessionSync,
  makeServiceWithIdentity,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const TARGET = "target-iss-6031";
const SOURCE_KEY = buildAgentSessionSyncSourceKey(TARGET);
const SESSION_ID = "present-but-unreadable";
const UPDATED_AT = "2026-08-11T12:01:00.000Z";

class UnreadableHydrationSource extends FakeSyncSource {
  loadCallCount = 0;
  deleteOnLoad = false;

  override loadSyncedSessions(ids: string[]): SyncedAgentSession[] {
    this.loadCallCount += 1;
    this.loadSyncedSessionIds.push(ids);
    if (this.deleteOnLoad) {
      for (const id of ids) {
        this.deleteSession(id);
      }
    }
    return [];
  }
}

function outboxRowFor(source: FakeSyncSource, id: string) {
  return [...source.outbox.values()].find(
    (row) => row.sourceKey === SOURCE_KEY && row.id === id
  );
}

function warningsMentioning(id: string): string[] {
  return gatewayLog
    .getEntries()
    .filter((entry) => entry.level === "warn" && entry.message.includes(id))
    .map((entry) => entry.message);
}

test("ISS-6031: an empty hydration of a session still present in `sessions` is NOT dead-lettered", async () => {
  gatewayLog.clear();
  const source = new UnreadableHydrationSource([
    makeSyncedSession(SESSION_ID, UPDATED_AT),
  ]);
  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(batch.sessions.map((s) => s.externalSessionId));
      return Promise.resolve({ accepted: true as const });
    },
    TARGET
  );

  service.start();
  await flushAgentSessionSync();
  const progress = service.getSyncProgress();
  service.stop();

  assert.ok(
    source.loadCallCount > 0,
    "the production hydration path ran (otherwise this proves nothing)"
  );
  assert.deepEqual(sent, [], "nothing could be built, so nothing was sent");

  const outbox = outboxRowFor(source, SESSION_ID);
  assert.notEqual(
    outbox?.status,
    "dead_lettered",
    "a session whose row is still in `sessions` must never be dead-lettered on an empty read"
  );
  assert.equal(
    progress.deadLetteredSessions,
    0,
    "no dead-letter is recorded for a present session"
  );

  assert.deepEqual(
    source.findExistingSessionIdCalls,
    [[SESSION_ID]],
    "the service probed local presence before deciding anything"
  );

  const warnings = warningsMentioning(SESSION_ID);
  assert.ok(
    warnings.length > 0,
    "the withheld session is surfaced, not silently swallowed"
  );
  for (const message of warnings) {
    assert.ok(
      !message.includes("locally deleted"),
      `no warning may claim a local deletion: ${message}`
    );
  }
  assert.ok(
    warnings.some((message) => message.includes("still has a row")),
    "the warning reports the observation (the row is still present)"
  );
});

test("ISS-6031: a session that IS gone from `sessions` is still confirmed-absent and dead-lettered (FEA-3473 preserved)", async () => {
  gatewayLog.clear();
  const source = new UnreadableHydrationSource([
    makeSyncedSession(SESSION_ID, UPDATED_AT),
  ]);
  source.deleteOnLoad = true;
  const service = makeServiceWithIdentity(
    source,
    async () => ({ accepted: true }),
    TARGET
  );

  service.start();
  await flushAgentSessionSync();
  service.stop();

  const outbox = outboxRowFor(source, SESSION_ID);
  assert.equal(
    outbox?.status,
    "dead_lettered",
    "a PROVEN absence is still recorded rather than silently dropped"
  );
  assert.equal(
    outbox?.reason,
    "unhydratable",
    "the outbox/telemetry reason string is a contract and is unchanged"
  );
  for (const message of warningsMentioning(SESSION_ID)) {
    assert.ok(
      !message.includes("locally deleted"),
      `even the confirmed-absent line reports the observation, not a cause: ${message}`
    );
  }
});

test("ISS-6031: a source with no presence probe can never confirm an absence, so nothing is disposed of", async () => {
  gatewayLog.clear();
  const source = new UnreadableHydrationSource([
    makeSyncedSession(SESSION_ID, UPDATED_AT),
  ]);
  Reflect.set(source, "findExistingSessionIds", undefined);
  const service = makeServiceWithIdentity(
    source,
    async () => ({ accepted: true }),
    TARGET
  );

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.notEqual(
    outboxRowFor(source, SESSION_ID)?.status,
    "dead_lettered",
    "an unverifiable absence must not be treated as a proven one"
  );
});

test("ISS-6031: a PARTIAL hydration miss is accounted for, not silently omitted from the batch", async () => {
  gatewayLog.clear();
  const MISSING = "missing-from-hydration";
  const HYDRATES = "hydrates-fine";
  class PartialMissSource extends FakeSyncSource {
    override loadSyncedSessions(ids: string[]) {
      return super.loadSyncedSessions(ids.filter((id) => id !== MISSING));
    }
  }
  const source = new PartialMissSource([
    makeSyncedSession(MISSING, "2026-08-12T03:29:06.102Z"),
    makeSyncedSession(HYDRATES, "2026-08-12T03:30:00.000Z"),
  ]);
  const service = makeServiceWithIdentity(
    source,
    () => Promise.resolve({ accepted: true as const }),
    TARGET
  );

  service.start();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.ok(
    source.findExistingSessionIdCalls.flat().includes(MISSING),
    "the id the hydration did not return is probed, not silently skipped"
  );
  assert.notEqual(
    outboxRowFor(source, MISSING)?.status,
    "dead_lettered",
    "it is still present in `sessions`, so it must not be disposed of"
  );
  assert.ok(
    warningsMentioning(MISSING).length > 0,
    "the partial miss is surfaced rather than swallowed"
  );
});
