import assert from "node:assert/strict";
import { Harness } from "@repo/lib/harness/types";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { settleSelfContinuedDrain } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "compute-target-iss4650";

const UNKNOWN_FUTURE_HARNESS = "future-cli";

function sessionWithHarness(id: string, harness: string): SyncedAgentSession {
  return { ...makeSyncedSession(id, "2026-06-08T13:00:00.000Z"), harness };
}

async function captureUploadedSessionIds(
  sessions: SyncedAgentSession[]
): Promise<Set<string>> {
  const source = new FakeSyncSource(sessions);
  const uploaded = new Set<string>();
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: (batch) => {
      for (const session of batch.sessions) {
        uploaded.add(session.externalSessionId);
      }
      return Promise.resolve({ accepted: true as const });
    },
  });
  service.start();
  try {
    await settleSelfContinuedDrain(service);
  } finally {
    service.stop();
  }
  return uploaded;
}

test("ISS-4650: an OpenCode session reaches the upload payload, not just the queue", async () => {
  const uploaded = await captureUploadedSessionIds([
    sessionWithHarness("s-claude", Harness.Claude),
    sessionWithHarness("s-opencode", Harness.OpenCode),
  ]);

  assert.ok(
    uploaded.has("s-opencode"),
    "the OpenCode session must appear in the captured sendBatch payload"
  );
  assert.ok(
    uploaded.has("s-claude"),
    "the Claude session uploads too (sanity: the corpus is not empty)"
  );
});

test("ISS-4650: an unknown/future harness reaches the upload payload (version-skew)", async () => {
  const uploaded = await captureUploadedSessionIds([
    sessionWithHarness("s-future", UNKNOWN_FUTURE_HARNESS),
  ]);

  assert.ok(
    uploaded.has("s-future"),
    "an unknown harness must still upload (default-include, never silently withheld)"
  );
});
