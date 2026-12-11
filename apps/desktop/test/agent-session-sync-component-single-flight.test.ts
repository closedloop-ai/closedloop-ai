import assert from "node:assert/strict";
import { test } from "vitest";
import type { ComponentSyncSendResult } from "../src/main/agent-sync/agent-component-sync-dead-letter.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import type { AgentComponentCursorRow } from "../src/main/agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  acceptedResult,
  flush,
  syncedFor,
} from "./agent-session-sync-component-test-utils.js";

const COMPUTE_TARGET = "target-single-flight";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test("component single-flight: a tick that fires while a prior upload is in flight does not start a second concurrent run", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "a", last_seen_at: "2026-07-20T10:00:00.000Z" },
    { id: "b", last_seen_at: "2026-07-20T11:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));

  let cursorReadCount = 0;
  let sendCount = 0;
  const sends: string[][] = [];
  const firstSend = deferred<ComponentSyncSendResult>();

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) => {
      cursorReadCount++;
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
    sendComponents: (payload) => {
      sends.push(payload.components.map((c) => c.externalId));
      sendCount++;
      return sendCount === 1
        ? firstSend.promise
        : Promise.resolve(acceptedResult());
    },
  };

  const service = new AgentSessionSyncService(options);

  service.start();
  await flush();

  assert.equal(sends.length, 1, "first tick issues exactly one send");
  assert.equal(cursorReadCount, 1, "first tick reads the cursor exactly once");

  service.refresh();
  await flush();
  service.refresh();
  await flush();

  assert.equal(
    cursorReadCount,
    1,
    "ticks that fire during an in-flight run must not re-read the cursor"
  );
  assert.equal(
    sends.length,
    1,
    "ticks that fire during an in-flight run must not launch a second send"
  );

  firstSend.resolve(acceptedResult());
  await flush();

  service.refresh();
  await flush();
  service.stop();

  assert.equal(
    cursorReadCount,
    2,
    "after the in-flight run completes, the next tick reads the cursor again (guard released)"
  );

  const flatSends = sends.flat();
  assert.deepEqual(
    flatSends,
    [...new Set(flatSends)],
    "no component id is uploaded more than once"
  );
});

test("component single-flight: stop() mid-flight clears the guard so a restart of the same instance still syncs", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "a", last_seen_at: "2026-07-20T10:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));

  let cursorReadCount = 0;
  let sendCount = 0;
  const firstSend = deferred<ComponentSyncSendResult>();

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) => {
      cursorReadCount++;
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
      sendCount++;
      return sendCount === 1
        ? firstSend.promise
        : Promise.resolve(acceptedResult());
    },
  };

  const service = new AgentSessionSyncService(options);

  service.start();
  await flush();
  assert.equal(cursorReadCount, 1, "first tick reads the cursor once");

  service.stop();
  firstSend.resolve(acceptedResult());
  await flush();

  service.start();
  await flush();
  service.stop();

  assert.equal(
    cursorReadCount,
    2,
    "after stop() mid-flight, a restart still reads the cursor (guard was reset)"
  );
});
