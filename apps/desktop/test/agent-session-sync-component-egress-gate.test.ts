import assert from "node:assert/strict";
import { test } from "vitest";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import type { AgentComponentCursorRow } from "../src/main/agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  acceptedResult,
  flush,
  syncedFor,
} from "./agent-session-sync-component-test-utils.js";

const COMPUTE_TARGET = "target-egress-gate";

function oneRow(): {
  rows: AgentComponentCursorRow[];
  rowsById: Map<string, AgentComponentCursorRow>;
} {
  const rows: AgentComponentCursorRow[] = [
    { id: "a", last_seen_at: "2026-07-20T10:00:00.000Z" },
  ];
  return { rows, rowsById: new Map(rows.map((r) => [r.id, r])) };
}

test("component sync continues when session metadata consent is unavailable", async () => {
  gatewayLog.clear();
  const { rows, rowsById } = oneRow();

  let tierAllowed = true;
  let sendCount = 0;

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    isCloudSyncTierAllowed: () => tierAllowed,
    sendBatch: () => Promise.resolve({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) => {
      const after = rows.filter(
        (r) =>
          (r.last_seen_at ?? "") > sinceTs ||
          ((r.last_seen_at ?? "") === sinceTs && r.id > sinceId)
      );
      return Promise.resolve(after);
    },
    loadComponentRows: (ids) => {
      tierAllowed = false;
      return Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      );
    },
    sendComponents: () => {
      sendCount += 1;
      return Promise.resolve(acceptedResult());
    },
  };

  const service = new AgentSessionSyncService(options);
  service.start();
  await service.whenComponentSyncSettled();
  await flush();
  service.stop();

  assert.equal(
    sendCount,
    1,
    "component inventory is delivered even when session metadata is withheld"
  );
});

test("component egress gate: a compute-target switch during the row load aborts the send BEFORE it POSTs", async () => {
  gatewayLog.clear();
  const { rows, rowsById } = oneRow();

  let target: string | null = COMPUTE_TARGET;
  let sendCount = 0;

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => target,
    isCloudSyncTierAllowed: () => true,
    sendBatch: () => Promise.resolve({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) => {
      const after = rows.filter(
        (r) =>
          (r.last_seen_at ?? "") > sinceTs ||
          ((r.last_seen_at ?? "") === sinceTs && r.id > sinceId)
      );
      return Promise.resolve(after);
    },
    loadComponentRows: (ids) => {
      target = "target-egress-gate-2";
      return Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      );
    },
    sendComponents: () => {
      sendCount += 1;
      return Promise.resolve(acceptedResult());
    },
  };

  const service = new AgentSessionSyncService(options);
  service.start();
  await service.whenComponentSyncSettled();
  await flush();
  service.stop();

  assert.equal(
    sendCount,
    0,
    "the batch must not POST once the compute target switched during the load"
  );
});

test("component egress gate: a permitted, same-target drain still POSTs (no false abort)", async () => {
  gatewayLog.clear();
  const { rows, rowsById } = oneRow();

  let sendCount = 0;

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    isCloudSyncTierAllowed: () => true,
    sendBatch: () => Promise.resolve({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) => {
      const after = rows.filter(
        (r) =>
          (r.last_seen_at ?? "") > sinceTs ||
          ((r.last_seen_at ?? "") === sinceTs && r.id > sinceId)
      );
      return Promise.resolve(after);
    },
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: () => {
      sendCount += 1;
      return Promise.resolve(acceptedResult());
    },
  };

  const service = new AgentSessionSyncService(options);
  service.start();
  await service.whenComponentSyncSettled();
  await flush();
  service.stop();

  assert.equal(sendCount, 1, "a permitted drain sends exactly once");
});

test("component sync runs on a Desktop that boots with session-metadata consent already off", async () => {
  gatewayLog.clear();
  const { rows, rowsById } = oneRow();

  let sendCount = 0;

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    isCloudSyncTierAllowed: () => false,
    sendBatch: () => Promise.resolve({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) => {
      const after = rows.filter(
        (r) =>
          (r.last_seen_at ?? "") > sinceTs ||
          ((r.last_seen_at ?? "") === sinceTs && r.id > sinceId)
      );
      return Promise.resolve(after);
    },
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: () => {
      sendCount += 1;
      return Promise.resolve(acceptedResult());
    },
  };

  const service = new AgentSessionSyncService(options);
  service.start();
  await service.whenComponentSyncSettled();
  await flush();
  service.stop();

  assert.equal(
    sendCount,
    1,
    "the component lane must tick even though the session lane never can"
  );
});
