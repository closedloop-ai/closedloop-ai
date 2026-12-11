import assert from "node:assert/strict";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { test } from "vitest";
import type {
  AgentSessionSyncBatch,
  SyncedAgentSession,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { flushAgentSessionSync } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const TURN_TEXT_SENTINEL = "clsentinel-wiring-user-prompt";

test("the sync service withholds turn text when the machine is on the metadata level", async () => {
  const sent = await sendOneBatchAtLevel(DataSyncLevel.Metadata);
  assert.ok(sent.length > 0, "no batch was sent, so nothing was observed");
  assert.equal(
    JSON.stringify(sent).includes(TURN_TEXT_SENTINEL),
    false,
    "a metadata-level machine shipped turn text — the service is not forwarding its data-sync level to the payload producer"
  );
});

test("the sync service still ships turn text when the machine is on the full level", async () => {
  const sent = await sendOneBatchAtLevel(DataSyncLevel.Full);
  assert.ok(sent.length > 0, "no batch was sent, so nothing was observed");
  assert.equal(
    JSON.stringify(sent).includes(TURN_TEXT_SENTINEL),
    true,
    "a full-level machine shipped no turn text — the service is withholding content the consent card says syncs at this level"
  );
});

async function sendOneBatchAtLevel(
  level: DataSyncLevel
): Promise<AgentSessionSyncBatch[]> {
  const source = new FakeSyncSource([sessionWithTurnText()]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getDataSyncLevel: () => level,
    sendBatch: (batch) => {
      sent.push(batch);
      return Promise.resolve({ accepted: true });
    },
  });
  service.start();
  await flushAgentSessionSync();
  service.stop();
  return sent;
}

function sessionWithTurnText(): SyncedAgentSession {
  return {
    ...makeSyncedSession("policy-wiring-session", "2026-06-08T12:00:00.000Z"),
    metadata: {
      messages: [
        {
          role: "user",
          timestamp: "2026-06-08T12:00:00.000Z",
          text: TURN_TEXT_SENTINEL,
        },
      ],
    } as SyncedAgentSession["metadata"],
  };
}
