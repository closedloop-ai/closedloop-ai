import assert from "node:assert/strict";
import { test } from "vitest";
import type { AgentSessionSyncBatch } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { flushAgentSessionSync } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

test("a corpus parsed before consent uploads once the chosen tier permits sync", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("pre-consent-1", "2026-08-12T12:01:00.000Z"),
    makeSyncedSession("pre-consent-2", "2026-08-12T12:02:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  let tierPermitsSync = false;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    isCloudSyncTierAllowed: () => tierPermitsSync,
    getSource: () => source,
    sendBatch: (batch) => {
      sent.push(batch);
      return Promise.resolve({ accepted: true });
    },
  });

  service.start();
  await flushAgentSessionSync();
  assert.equal(
    sent.length,
    0,
    "nothing may leave the machine before the consent question is answered"
  );

  tierPermitsSync = true;
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(
    sent
      .flatMap((batch) =>
        batch.sessions.map((session) => session.externalSessionId)
      )
      .sort(),
    ["pre-consent-1", "pre-consent-2"],
    "the level chosen at the takeover applies to history parsed before it"
  );
});

test("choosing Off leaves that same corpus on the machine", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("stays-local", "2026-08-12T12:01:00.000Z"),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    isCloudSyncTierAllowed: () => false,
    getSource: () => source,
    sendBatch: (batch) => {
      sent.push(batch);
      return Promise.resolve({ accepted: true });
    },
  });

  service.start();
  await flushAgentSessionSync();
  service.refresh();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(sent.length, 0);
});
