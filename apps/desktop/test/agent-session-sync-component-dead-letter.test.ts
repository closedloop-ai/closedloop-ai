import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD } from "../src/main/agent-sync/agent-component-sync-dead-letter.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import type {
  AgentComponentCursorRow,
  AgentSessionSyncSource,
  PersistedSyncState,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { buildAgentComponentSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  flush,
  laneFailureResult,
  sendResultFor,
  syncedFor,
} from "./agent-session-sync-component-test-utils.js";
import { deferred } from "./deferred.js";

const COMPUTE_TARGET = "target-dead-letter";

const LANE_FAILURE_START_MS = 1_800_000_000_000;

afterEach(() => {
  vi.useRealTimers();
});

function makeKeysetTable(getRows: () => AgentComponentCursorRow[]) {
  const norm = (ts: string | null): string => ts ?? "";
  return {
    read(sinceTs: string, sinceId: string): AgentComponentCursorRow[] {
      const sorted = [...getRows()].sort((a, b) => {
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
      return sorted.filter((r) => {
        const t = norm(r.last_seen_at);
        return t > sinceTs || (t === sinceTs && r.id > sinceId);
      });
    },
  };
}

async function settle(service: AgentSessionSyncService): Promise<void> {
  await service.whenComponentSyncSettled();
  await flush();
}

async function driveTicks(service: AgentSessionSyncService, ticks: number) {
  service.start();
  await settle(service);
  for (let i = 1; i < ticks; i++) {
    service.refresh();
    await settle(service);
  }
}

test("dead-letter: a permanently-failing item is dead-lettered to the back of the line and the lane ADVANCES (items behind it sync)", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "poison", last_seen_at: "2026-07-20T10:00:00.000Z" },
    { id: "good-1", last_seen_at: "2026-07-20T11:00:00.000Z" },
    { id: "good-2", last_seen_at: "2026-07-20T12:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);
  const sends: string[][] = [];

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: (payload) => {
      const ids = payload.components.map((c) => c.externalId);
      sends.push(ids);
      return Promise.resolve(sendResultFor(!ids.includes("poison")));
    },
  };

  const service = new AgentSessionSyncService(options);
  await driveTicks(service, COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD + 6);
  const progress = service.getSyncProgress();
  service.stop();

  const uploaded = new Set(sends.flat());
  assert.ok(
    uploaded.has("good-1") && uploaded.has("good-2"),
    "both rows behind the poison item synced (lane advanced past the dead-letter)"
  );
  assert.equal(
    progress.deadLetteredComponents,
    1,
    "the poison item is surfaced as dead-lettered"
  );
});

test("dead-letter (mutation guard): while the batch stays in place below the threshold, the lane does NOT advance past the poison item", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "poison", last_seen_at: "2026-07-20T10:00:00.000Z" },
    { id: "good-1", last_seen_at: "2026-07-20T11:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);
  const sends: string[][] = [];

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: (payload) => {
      const ids = payload.components.map((c) => c.externalId);
      sends.push(ids);
      return Promise.resolve(sendResultFor(!ids.includes("poison")));
    },
  };

  const service = new AgentSessionSyncService(options);
  await driveTicks(service, COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD - 1);
  const progress = service.getSyncProgress();
  service.stop();

  const uploaded = new Set(sends.flat());
  assert.ok(
    !uploaded.has("good-1"),
    "below the threshold the cursor stays put — the item behind the poison item is still blocked"
  );
  assert.ok(
    sends.every((batch) => batch.includes("poison")),
    "the lane re-sends the same poison batch while under the retry budget"
  );
  assert.equal(
    progress.deadLetteredComponents,
    0,
    "nothing dead-lettered yet below the threshold"
  );
});

test("dead-letter: once drained, the immediately-due re-attempt clears the item when its failure resolves (never dropped)", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "poison", last_seen_at: "2026-07-20T10:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);
  let calls = 0;

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: () => {
      calls += 1;
      return Promise.resolve(
        sendResultFor(calls > COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD)
      );
    },
  };

  const service = new AgentSessionSyncService(options);
  await driveTicks(service, COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD + 3);
  const progress = service.getSyncProgress();
  service.stop();

  assert.ok(
    calls > COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD,
    "the drained lane actually re-attempted the dead-lettered item"
  );
  assert.equal(
    progress.deadLetteredComponents,
    0,
    "the dead-lettered item cleared once its re-attempt succeeded (never dropped)"
  );
});

test("dead-letter: newer incremental work is NEVER starved — a dead-lettered item waits while the live cursor still has rows", async () => {
  gatewayLog.clear();

  const good: AgentComponentCursorRow[] = [
    { id: "good-1", last_seen_at: "2026-07-20T11:00:00.000Z" },
    { id: "good-2", last_seen_at: "2026-07-20T12:00:00.000Z" },
    { id: "good-3", last_seen_at: "2026-07-20T13:00:00.000Z" },
  ];
  const rows: AgentComponentCursorRow[] = [
    { id: "poison", last_seen_at: "2026-07-20T10:00:00.000Z" },
    ...good,
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);
  const reattemptedPoison: string[] = [];
  let poisonDeadLettered = false;

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: (payload) => {
      const ids = payload.components.map((c) => c.externalId);
      if (poisonDeadLettered && ids.includes("poison")) {
        reattemptedPoison.push(...ids);
      }
      return Promise.resolve(sendResultFor(!ids.includes("poison")));
    },
  };

  const service = new AgentSessionSyncService(options);
  service.start();
  await settle(service);
  for (let i = 1; i < COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD; i++) {
    service.refresh();
    await settle(service);
  }
  poisonDeadLettered = true;

  service.refresh();
  await settle(service);
  assert.deepEqual(
    reattemptedPoison,
    [],
    "no dead-letter re-attempt while newer/incremental rows are still pending"
  );

  service.stop();
});

test("dead-letter durability: a poison item survives a cold restart — persisted onto the cursor row and re-driven by a fresh service instance", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "poison", last_seen_at: "2026-07-20T10:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);

  const store = new Map<string, PersistedSyncState>();
  const source: Pick<
    AgentSessionSyncSource,
    "loadSyncState" | "advanceSyncState"
  > = {
    loadSyncState: (key: string) => store.get(key) ?? null,
    advanceSyncState: (key: string, state: PersistedSyncState) => {
      store.set(key, state);
    },
  };

  const makeOptions = (sends: string[][]): AgentSessionSyncServiceOptions => ({
    isHttpReady: () => true,
    getSource: () => source as AgentSessionSyncSource,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: (payload) => {
      const ids = payload.components.map((c) => c.externalId);
      sends.push(ids);
      return Promise.resolve(sendResultFor(!ids.includes("poison")));
    },
  });

  const sends1: string[][] = [];
  const service1 = new AgentSessionSyncService(makeOptions(sends1));
  await driveTicks(service1, COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD);
  assert.equal(
    service1.getSyncProgress().deadLetteredComponents,
    1,
    "poison dead-lettered on the first instance"
  );
  service1.stop();
  assert.deepEqual(
    store.get(buildAgentComponentSyncSourceKey(COMPUTE_TARGET))
      ?.deadLetteredIds,
    ["poison"],
    "the dead-letter id was persisted onto the durable cursor row"
  );

  const sends2: string[][] = [];
  const service2 = new AgentSessionSyncService(makeOptions(sends2));
  await driveTicks(service2, 3);
  const progress2 = service2.getSyncProgress();
  service2.stop();

  assert.ok(
    sends2.some((batch) => batch.includes("poison")),
    "the restarted instance re-drove the dead-lettered poison item (never stranded)"
  );
  assert.equal(
    progress2.deadLetteredComponents,
    1,
    "still tracked as dead-lettered after restart (failure persists) — not dropped"
  );
});

test("lane-failure: a lane-wide send failure (401/403/network/5xx) does NOT dead-letter or advance the cursor", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "healthy", last_seen_at: "2026-07-20T10:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);
  const sends: string[][] = [];

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: (payload) => {
      sends.push(payload.components.map((c) => c.externalId));
      return Promise.resolve(laneFailureResult());
    },
  };

  const service = new AgentSessionSyncService(options);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(LANE_FAILURE_START_MS);
  service.start();
  await settle(service);
  for (
    let tick = 1;
    tick < COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD + 4;
    tick++
  ) {
    vi.setSystemTime(LANE_FAILURE_START_MS + tick * 61 * 60_000);
    service.refresh();
    await settle(service);
  }
  const progress = service.getSyncProgress();
  service.stop();

  assert.equal(
    progress.deadLetteredComponents,
    0,
    "a lane-wide failure must NEVER dead-letter — nothing charged the poison budget"
  );
  assert.ok(
    sends.length > COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD,
    "the same batch kept retrying in place (cursor never advanced past it)"
  );
  assert.ok(
    sends.every((batch) => batch.length === 1 && batch[0] === "healthy"),
    "every retry re-sent the SAME healthy row — the cursor did not walk forward"
  );
});

test("live-path clear: a dead-lettered row that re-enters the live cursor and succeeds has its dead-letter entry cleared (no stale Settings count, no re-send)", async () => {
  gatewayLog.clear();

  const poison: AgentComponentCursorRow = {
    id: "flaky",
    last_seen_at: "2026-07-20T10:00:00.000Z",
  };
  let failSend = true;
  const rows: AgentComponentCursorRow[] = [poison];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: () => Promise.resolve(sendResultFor(!failSend)),
  };

  const service = new AgentSessionSyncService(options);
  await driveTicks(service, COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD + 1);
  assert.equal(
    service.getSyncProgress().deadLetteredComponents,
    1,
    "the row dead-lettered after repeated failures"
  );

  poison.last_seen_at = "2026-07-20T20:00:00.000Z";
  failSend = false;
  service.refresh();
  await settle(service);
  service.refresh();
  await settle(service);

  const progress = service.getSyncProgress();
  service.stop();
  assert.equal(
    progress.deadLetteredComponents,
    0,
    "the live-path success cleared the row's dead-letter entry (no stale count / re-send)"
  );
});

test("supersession: a send that resolves AFTER stop() (identity reset) does not write stale boundary/cursor state back", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "poison", last_seen_at: "2026-07-20T10:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);

  const heldSend = deferred<ReturnType<typeof laneFailureResult>>();

  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: () => heldSend.promise,
  };

  const service = new AgentSessionSyncService(options);
  service.start();
  await flush();

  service.stop();

  heldSend.resolve({
    outcome: "batch-rejected",
    firstUnsentChunkIndex: 0,
    chunkCount: 1,
  });
  await settle(service);

  const service2 = new AgentSessionSyncService(options);
  const progress = service2.getSyncProgress();
  service2.stop();
  assert.equal(
    progress.deadLetteredComponents,
    0,
    "the superseded send did not write a dead-letter into the cleared/new tracker"
  );
});

test("settle identity: a second tick while a slow send is held open does NOT let whenComponentSyncSettled resolve early (davetho review)", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "slow", last_seen_at: "2026-07-20T10:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);
  const sends: string[][] = [];

  const held = deferred<ReturnType<typeof sendResultFor>>();
  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: (payload) => {
      sends.push(payload.components.map((c) => c.externalId));
      return held.promise;
    },
  };

  const service = new AgentSessionSyncService(options);
  service.start();
  await flush();
  service.refresh();
  await flush();

  const marker = Symbol("not-settled");
  const settledFlag = { done: false };
  const settlePromise = service.whenComponentSyncSettled().then(() => {
    settledFlag.done = true;
  });
  const raced = await Promise.race([
    settlePromise.then(() => "settled" as const),
    Promise.resolve(marker),
  ]);
  assert.equal(
    raced,
    marker,
    "whenComponentSyncSettled resolved before the held-open send completed"
  );
  assert.equal(
    settledFlag.done,
    false,
    "settle must still be pending while the real send is in flight"
  );

  held.resolve(sendResultFor(true));
  await settlePromise;
  await flush();
  assert.equal(
    settledFlag.done,
    true,
    "settle resolves once the real send lands"
  );
  assert.equal(
    sends.length,
    1,
    "the bounced tick did not launch a second concurrent send"
  );
  service.stop();
});

test("ISS-8593: a dead-lettered TOMBSTONE is persisted as such, so a restart knows the tracker is its only re-drive", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    {
      id: "poison",
      last_seen_at: "2026-07-20T10:00:00.000Z",
      uninstalled_at: "2026-07-20T09:00:00.000Z",
    },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);

  const store = new Map<string, PersistedSyncState>();
  const source: Pick<
    AgentSessionSyncSource,
    "loadSyncState" | "advanceSyncState"
  > = {
    loadSyncState: (key: string) => store.get(key) ?? null,
    advanceSyncState: (key: string, state: PersistedSyncState) => {
      store.set(key, state);
    },
  };

  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source as AgentSessionSyncSource,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: () => Promise.resolve(sendResultFor(false)),
  });
  await driveTicks(service, COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD + 2);
  service.stop();

  const persisted = store.get(buildAgentComponentSyncSourceKey(COMPUTE_TARGET));
  assert.deepEqual(
    persisted?.deadLetteredIds,
    ["poison"],
    "the id list a pre-ISS-8593 reader sees is unchanged"
  );
  assert.deepEqual(
    persisted?.deadLetterAttempts?.map(({ id, attempts, tombstoned }) => ({
      id,
      attempts,
      tombstoned,
    })),
    [{ id: "poison", attempts: 1, tombstoned: true }],
    "and the tombstone flag read off the cursor row reached the durable cursor through the real lane — `attempts` is 1, not 0, because the drained re-attempt these ticks run now REACHES the row (ISS-8593, whitlockk review) instead of leaving it frozen at the pre-recovery snapshot"
  );
  assert.equal(
    typeof persisted?.deadLetterAttempts?.[0]?.retryAfterEpochMs,
    "number",
    "the row also carries an absolute deadline, so a restart resumes it instead of restarting the clock"
  );
});

test("ISS-8593: a LIVE dead-lettered row is persisted as re-drivable (the tombstone flag is read, not assumed)", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "poison", last_seen_at: "2026-07-20T10:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);

  const store = new Map<string, PersistedSyncState>();
  const source: Pick<
    AgentSessionSyncSource,
    "loadSyncState" | "advanceSyncState"
  > = {
    loadSyncState: (key: string) => store.get(key) ?? null,
    advanceSyncState: (key: string, state: PersistedSyncState) => {
      store.set(key, state);
    },
  };

  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source as AgentSessionSyncSource,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: () => Promise.resolve(sendResultFor(false)),
  });
  await driveTicks(service, COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD + 2);
  service.stop();

  assert.deepEqual(
    store
      .get(buildAgentComponentSyncSourceKey(COMPUTE_TARGET))
      ?.deadLetterAttempts?.map(({ id, attempts, tombstoned }) => ({
        id,
        attempts,
        tombstoned,
      })),
    [{ id: "poison", attempts: 1, tombstoned: false }],
    "an installed row is recorded as re-drivable — `attempts` is 1 for the same reason as the tombstone case above: the drained re-attempt's failure now reaches the durable row"
  );
});

test("ISS-8593: a malformed deadLetterAttempts reply from the db host cannot throw into the lane's tick or poison the backoff", async () => {
  gatewayLog.clear();

  const rows: AgentComponentCursorRow[] = [
    { id: "healthy", last_seen_at: "2026-07-20T11:00:00.000Z" },
  ];
  const rowsById = new Map(rows.map((r) => [r.id, r]));
  const table = makeKeysetTable(() => rows);
  const sourceKey = buildAgentComponentSyncSourceKey(COMPUTE_TARGET);

  const store = new Map<string, PersistedSyncState>();
  store.set(sourceKey, {
    observedTopUpdatedAt: "",
    observedIdsAtTopUpdatedAt: [""],
    deadLetteredIds: ["stranded"],
    deadLetterAttempts: [
      { id: "stranded", attempts: 1.5, tombstoned: true },
      "not-a-record",
    ] as never,
  });
  const source: Pick<
    AgentSessionSyncSource,
    "loadSyncState" | "advanceSyncState"
  > = {
    loadSyncState: (key: string) => store.get(key) ?? null,
    advanceSyncState: (key: string, state: PersistedSyncState) => {
      store.set(key, state);
    },
  };

  const sends: string[][] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source as AgentSessionSyncSource,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: (sinceTs, sinceId) =>
      Promise.resolve(table.read(sinceTs, sinceId).slice(0, 1)),
    loadComponentRows: (ids) =>
      Promise.resolve(
        ids.map((id) => syncedFor(id, rowsById.get(id)?.last_seen_at ?? null))
      ),
    sendComponents: (payload) => {
      const ids = payload.components.map((c) => c.externalId);
      sends.push(ids);
      return Promise.resolve(sendResultFor(!ids.includes("stranded")));
    },
  });
  await driveTicks(service, 3);
  const progress = service.getSyncProgress();
  service.stop();

  assert.ok(
    sends.some((batch) => batch.includes("healthy")),
    "the lane kept running — the malformed bookkeeping did not abort the tick"
  );
  assert.equal(
    progress.deadLetteredComponents,
    1,
    "the id itself still seeded from deadLetteredIds; only its unusable bookkeeping was dropped"
  );
  assert.deepEqual(
    store
      .get(sourceKey)
      ?.deadLetterAttempts?.map(({ id, attempts, tombstoned }) => ({
        id,
        attempts,
        tombstoned,
      })),
    [{ id: "stranded", attempts: 1, tombstoned: true }],
    "the fractional attempt count is still refused — the entry seeded at 0 and re-persists at 1, one whole step up the ladder from the drained re-attempt, never at the 1.5 the db host offered. ISS-8593 (marisolashgrove review) changed the FLAG beside it: this record was destroyed by the codec, so nothing in the reply can still say whether the row was tombstoned, and seeding it re-drivable (the pre-review outcome this line used to pin) made the cap free to evict the one row nothing else can ever re-drive. It now fails CLOSED. The two halves are independent on purpose: an unusable NUMBER is discarded because a fabricated attempt count is worse than a reset one, while an unusable FLAG is resolved toward protection because the costs are asymmetric — over-protection is corrected by the next healthy snapshot, eviction is permanent."
  );
});
