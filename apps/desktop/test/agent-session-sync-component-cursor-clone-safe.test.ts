import assert from "node:assert/strict";
import { test } from "vitest";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import type { AgentComponentCursorRow } from "../src/main/agent-sync/agent-session-sync-source.js";
import { createDbHostAgentDatabase } from "../src/main/database/db-host/db-host-agent-database.js";
import type { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  acceptedResult,
  syncedFor,
} from "./agent-session-sync-component-test-utils.js";

const COMPUTE_TARGET = "target-clone-safe";
const BIND_OP_RE = /\.(bind|call|apply)$/;

type RecordedInvoke = { op: string; args: unknown[] };

function makeCapturingClient(recorded: RecordedInvoke[]): DbHostClient {
  return {
    invoke: (op: string, args: unknown[]) => {
      recorded.push({ op, args });
      return Promise.resolve();
    },
  } as unknown as DbHostClient;
}

test("component cursor persist dispatches a clone-safe advanceSyncState invoke through the DB-host proxy", async () => {
  gatewayLog.clear();

  const recorded: RecordedInvoke[] = [];
  const agentDatabase = createDbHostAgentDatabase(
    makeCapturingClient(recorded)
  );

  const rows: AgentComponentCursorRow[] = [
    { id: "cmp-1", last_seen_at: "2026-07-31T03:06:00.000Z" },
    { id: "cmp-2", last_seen_at: "2026-07-31T03:06:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));

  const uploads: string[][] = [];
  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => agentDatabase.syncSource,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs) => {
      if (sinceTs === "") {
        return Promise.resolve(rows);
      }
      return Promise.resolve([]);
    },
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: (payload) => {
      uploads.push(payload.components.map((c) => c.externalId));
      return Promise.resolve(acceptedResult());
    },
  };

  const service = new AgentSessionSyncService(options);
  service.start();
  await service.whenComponentSyncSettled();
  service.refresh();
  await service.whenComponentSyncSettled();
  service.stop();

  assert.deepEqual(uploads.flat().sort(), ["cmp-1", "cmp-2"]);

  const advanceInvokes = recorded.filter(
    (r) => r.op === "syncSource.advanceSyncState"
  );
  assert.ok(
    advanceInvokes.length >= 1,
    `expected an advanceSyncState invoke; recorded ops: ${recorded
      .map((r) => r.op)
      .join(", ")}`
  );

  const bindLike = recorded.filter((r) => BIND_OP_RE.test(r.op));
  assert.deepEqual(
    bindLike.map((r) => r.op),
    [],
    "no .bind/.call/.apply op path may be dispatched through the proxy"
  );

  for (const invoke of advanceInvokes) {
    assert.doesNotThrow(
      () => structuredClone(invoke.args),
      "advanceSyncState args must be structured-clone-safe"
    );
    const [sourceKey, state] = invoke.args as [string, unknown];
    assert.equal(typeof sourceKey, "string");
    assert.deepEqual(state, {
      observedTopUpdatedAt: "2026-07-31T03:06:00.000Z",
      observedIdsAtTopUpdatedAt: ["cmp-2"],
      deadLetteredIds: [],
      deadLetterAttempts: [],
    });
  }
});
