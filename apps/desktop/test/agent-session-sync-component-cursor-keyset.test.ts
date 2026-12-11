import assert from "node:assert/strict";
import { test } from "vitest";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import type {
  AgentComponentCursorRow,
  AgentSessionSyncSource,
  PersistedSyncState,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  AGENT_COMPONENT_BATCH_SIZE,
  AGENT_COMPONENT_SYNC_PAYLOAD_REVISION,
  AGENT_COMPONENT_SYNC_SOURCE_KIND,
  buildAgentComponentSyncSourceKey,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  acceptedResult,
  flush,
  syncedFor,
} from "./agent-session-sync-component-test-utils.js";

const COMPUTE_TARGET = "target-keyset";

function makeKeysetTable(rows: AgentComponentCursorRow[]) {
  const norm = (ts: string | null): string => ts ?? "";
  const sorted = [...rows].sort((a, b) => {
    const at = norm(a.last_seen_at);
    const bt = norm(b.last_seen_at);
    if (at !== bt) {
      return at < bt ? -1 : 1;
    }
    if (a.id === b.id) {
      return 0;
    }
    return a.id < b.id ? -1 : 1;
  });
  return {
    read(sinceTs: string, sinceId: string): AgentComponentCursorRow[] {
      return sorted.filter((r) => {
        const t = norm(r.last_seen_at);
        return t > sinceTs || (t === sinceTs && r.id > sinceId);
      });
    },
  };
}

function makeService(
  table: ReturnType<typeof makeKeysetTable>,
  rowsById: Map<string, AgentComponentCursorRow>
): { service: AgentSessionSyncService; uploads: string[][] } {
  const uploads: string[][] = [];
  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: (payload) => {
      uploads.push(payload.components.map((c) => c.externalId));
      return Promise.resolve(acceptedResult());
    },
  };
  return { service: new AgentSessionSyncService(options), uploads };
}

test("component cursor keyset: pages through a same-timestamp cluster larger than the batch, exactly-once, without stalling", async () => {
  gatewayLog.clear();

  const SHARED = "2026-07-12T14:08:43.186Z";
  const LATER = "2026-07-12T15:00:00.000Z";
  const clusterCount = 250;
  const laterCount = 60;
  const rows: AgentComponentCursorRow[] = [];
  for (let i = 0; i < clusterCount; i++) {
    rows.push({ id: `c-${String(i).padStart(4, "0")}`, last_seen_at: SHARED });
  }
  for (let i = 0; i < laterCount; i++) {
    rows.push({ id: `l-${String(i).padStart(4, "0")}`, last_seen_at: LATER });
  }
  assert.ok(
    clusterCount > AGENT_COMPONENT_BATCH_SIZE,
    "the shared cluster must exceed the batch size to exercise the bug"
  );

  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(rows);
  const { service, uploads } = makeService(table, rowsById);

  service.start();
  await flush();
  for (let i = 0; i < 8; i++) {
    service.refresh();
    await flush();
  }
  service.stop();

  const flatUploads = uploads.flat();
  const uniqueUploaded = new Set(flatUploads);

  assert.equal(
    uniqueUploaded.size,
    rows.length,
    `every component should sync; got ${uniqueUploaded.size}/${rows.length}`
  );
  for (const r of rows) {
    assert.ok(uniqueUploaded.has(r.id), `component ${r.id} was never synced`);
  }

  assert.equal(
    flatUploads.length,
    rows.length,
    `no component should be uploaded more than once; total sends ${flatUploads.length} vs ${rows.length} rows`
  );

  const batchesWithRows = uploads.filter((b) => b.length > 0);
  assert.equal(
    batchesWithRows.length,
    Math.ceil(rows.length / AGENT_COMPONENT_BATCH_SIZE),
    "lane pages in exactly ceil(total/batch) non-empty batches, then stops"
  );
  assert.equal(
    batchesWithRows[0].length,
    AGENT_COMPONENT_BATCH_SIZE,
    "first page fills the batch from the shared-timestamp cluster"
  );
});

test("component cursor keyset: a component whose last_seen_at advances past the cursor is re-synced (re-sync-on-change)", async () => {
  gatewayLog.clear();

  const T1 = "2026-07-12T10:00:00.000Z";
  const T2 = "2026-07-12T20:00:00.000Z";
  const rows: AgentComponentCursorRow[] = [
    { id: "a", last_seen_at: T1 },
    { id: "b", last_seen_at: T1 },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  let table = makeKeysetTable(rows);
  const uploads: string[][] = [];
  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId)),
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
  await flush();
  service.refresh();
  await flush();
  assert.deepEqual(uploads.flat(), ["a", "b"], "initial two synced once");

  const bumped: AgentComponentCursorRow = { id: "b", last_seen_at: T2 };
  rowsById.set("b", bumped);
  table = makeKeysetTable([{ id: "a", last_seen_at: T1 }, bumped]);

  service.refresh();
  await flush();
  service.stop();

  assert.deepEqual(
    uploads.flat(),
    ["a", "b", "b"],
    "the re-seen component (b) is re-synced after its last_seen_at advances"
  );
});

function makeStoreBackedService(
  table: ReturnType<typeof makeKeysetTable>,
  rowsById: Map<string, AgentComponentCursorRow>,
  store: Map<string, PersistedSyncState>
): { service: AgentSessionSyncService; uploads: string[][] } {
  const uploads: string[][] = [];
  const source: Pick<
    AgentSessionSyncSource,
    "loadSyncState" | "advanceSyncState"
  > = {
    loadSyncState: (key: string) => store.get(key) ?? null,
    advanceSyncState: (key: string, state: PersistedSyncState) => {
      store.set(key, state);
    },
  };
  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => source as AgentSessionSyncSource,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: (payload) => {
      uploads.push(payload.components.map((c) => c.externalId));
      return Promise.resolve(acceptedResult());
    },
  };
  return { service: new AgentSessionSyncService(options), uploads };
}

test("ISS-5029: the payload revision bump replays an already-drained component cursor, so an existing install starts sending the truncation marker", async () => {
  gatewayLog.clear();

  const SEEN = "2026-07-20T10:00:00.000Z";
  const rows: AgentComponentCursorRow[] = [
    { id: "c-1", last_seen_at: SEEN },
    { id: "c-2", last_seen_at: SEEN },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));

  assert.equal(
    AGENT_COMPONENT_SYNC_PAYLOAD_REVISION,
    "v4",
    "ISS-11327 bumped the component payload revision; see the constant's comment"
  );
  const currentKey = buildAgentComponentSyncSourceKey(COMPUTE_TARGET);
  const drainedLegacyKey = `${AGENT_COMPONENT_SYNC_SOURCE_KIND}:v2:${COMPUTE_TARGET}`;
  assert.notEqual(
    currentKey,
    drainedLegacyKey,
    "the cursor key must change, or hydration finds the drained watermark"
  );

  const drained: PersistedSyncState = {
    observedTopUpdatedAt: SEEN,
    observedIdsAtTopUpdatedAt: ["c-2"],
    deadLetteredIds: [],
  };

  const legacyStore = new Map<string, PersistedSyncState>([
    [drainedLegacyKey, { ...drained }],
  ]);
  const replay = makeStoreBackedService(
    makeKeysetTable(rows),
    rowsById,
    legacyStore
  );
  replay.service.start();
  await flush();
  replay.service.stop();

  assert.deepEqual(
    replay.uploads.flat(),
    ["c-1", "c-2"],
    "the whole inventory re-emits, carrying the marker for rows already below the old watermark"
  );

  const currentStore = new Map<string, PersistedSyncState>([
    [currentKey, { ...drained }],
  ]);
  const noReplay = makeStoreBackedService(
    makeKeysetTable(rows),
    rowsById,
    currentStore
  );
  noReplay.service.start();
  await flush();
  noReplay.service.stop();

  assert.deepEqual(
    noReplay.uploads.flat(),
    [],
    "a cursor drained under the CURRENT key still suppresses re-sending — the replay above comes from the key change, not an empty store"
  );
});
