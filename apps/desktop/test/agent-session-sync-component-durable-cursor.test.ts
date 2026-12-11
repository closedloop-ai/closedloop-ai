import assert from "node:assert/strict";
import { test } from "vitest";
import type { AgentComponentSyncLaneOptions } from "../src/main/agent-sync/agent-component-sync-lane-contract.js";
import { AgentComponentSyncLane } from "../src/main/agent-sync/agent-session-sync-component-lane.js";
import type {
  AgentComponentCursorRow,
  AgentSessionSyncSource,
  PersistedSyncState,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  AGENT_COMPONENT_SYNC_PAYLOAD_REVISION,
  buildAgentComponentSyncSourceKey,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  acceptedResult,
  syncedFor,
} from "./agent-session-sync-component-test-utils.js";

const COMPUTE_TARGET = "target-durable-cursor";
const SOURCE_KEY = buildAgentComponentSyncSourceKey(COMPUTE_TARGET);
const TS_A = "2026-08-01T10:00:00.000Z";
const TS_B = "2026-08-03T20:56:53.196Z";
const TS_C = "2026-08-06T20:26:04.113Z";

const PersistBehavior = {
  Ok: "ok",
  Reject: "reject",
  Hold: "hold",
} as const;
type PersistBehavior = (typeof PersistBehavior)[keyof typeof PersistBehavior];

type HeldPersist = {
  promise: Promise<void>;
  complete: () => void;
  fail: () => void;
};

type LaneFixtureOptions = {
  componentRows: AgentComponentCursorRow[];
  sourceAvailable: (tick: number, getSourceCall: number) => boolean;
  persistBehavior?: (persistCall: number) => PersistBehavior;
  seedDurable?: PersistedSyncState;
  computeTargetId?: (tick: number) => string;
};

function makeLaneFixture(fixture: LaneFixtureOptions) {
  const durableRows = new Map<string, PersistedSyncState>();
  if (fixture.seedDurable) {
    durableRows.set(SOURCE_KEY, fixture.seedDurable);
  }
  const persistCalls: PersistedSyncState[] = [];
  const persistKeys: string[] = [];
  const uploads: string[][] = [];
  const reads: Array<{ sinceTs: string; sinceId: string }> = [];
  const table: AgentComponentCursorRow[] = [...fixture.componentRows];
  let tick = 0;
  let getSourceCall = 0;

  const sortedTable = (): AgentComponentCursorRow[] =>
    [...table].sort((a, b) => {
      const at = a.last_seen_at ?? "";
      const bt = b.last_seen_at ?? "";
      if (at !== bt) {
        return at < bt ? -1 : 1;
      }
      return a.id < b.id ? -1 : 1;
    });

  const held: HeldPersist[] = [];
  let persistCall = 0;

  const recordPersist = (
    sourceKey: string,
    state: PersistedSyncState
  ): void => {
    persistCalls.push(state);
    persistKeys.push(sourceKey);
    durableRows.set(sourceKey, state);
  };

  const holdPersist = (
    sourceKey: string,
    state: PersistedSyncState
  ): Promise<void> => {
    let complete: () => void = () => undefined;
    let fail: () => void = () => undefined;
    const promise = new Promise<void>((resolve, reject) => {
      complete = () => {
        recordPersist(sourceKey, state);
        resolve();
      };
      fail = () => reject(new Error("db-host exited (code: 0)"));
    });
    held.push({ promise, complete, fail });
    return promise;
  };

  const source = {
    loadSyncState: (sourceKey: string) =>
      Promise.resolve(durableRows.get(sourceKey) ?? null),
    advanceSyncState: (sourceKey: string, state: PersistedSyncState) => {
      const behavior =
        fixture.persistBehavior?.(persistCall) ?? PersistBehavior.Ok;
      persistCall += 1;
      if (behavior === PersistBehavior.Reject) {
        return Promise.reject(new Error("db-host exited (code: 0)"));
      }
      if (behavior === PersistBehavior.Hold) {
        return holdPersist(sourceKey, state);
      }
      recordPersist(sourceKey, state);
      return Promise.resolve();
    },
  } as unknown as AgentSessionSyncSource;

  const targetFor = (currentTick: number): string =>
    fixture.computeTargetId?.(currentTick) ?? COMPUTE_TARGET;

  const options: AgentComponentSyncLaneOptions = {
    getSource: () => {
      const call = getSourceCall;
      getSourceCall += 1;
      return fixture.sourceAvailable(tick, call) ? source : null;
    },
    getSyncComputeTargetId: () => targetFor(tick),
    listComponentCursorRows: (sinceTs: string, sinceId: string) => {
      reads.push({ sinceTs, sinceId });
      return Promise.resolve(
        sortedTable().filter((r) => {
          const t = r.last_seen_at ?? "";
          return t > sinceTs || (t === sinceTs && r.id > sinceId);
        })
      );
    },
    loadComponentRows: (ids: string[]) =>
      Promise.resolve(
        ids.map((id) =>
          syncedFor(id, table.find((r) => r.id === id)?.last_seen_at ?? null)
        )
      ),
    sendComponents: (payload) => {
      uploads.push(payload.components.map((c) => c.externalId));
      return Promise.resolve(acceptedResult());
    },
  };
  const lane = new AgentComponentSyncLane(options, {
    getSourceStateGeneration: () => 1,
    isStarted: () => true,
  });
  return {
    lane,
    uploads,
    persistCalls,
    persistKeys,
    reads,
    durableCursor: (key = SOURCE_KEY): PersistedSyncState | null =>
      durableRows.get(key) ?? null,
    addRow(row: AgentComponentCursorRow): void {
      table.push(row);
    },
    async runTick(): Promise<void> {
      await lane.syncOnce();
      await lane.whenCursorPersistSettled();
      tick += 1;
      getSourceCall = 0;
    },
    async runDrainOnly(): Promise<void> {
      await lane.syncOnce();
      tick += 1;
      getSourceCall = 0;
    },
    async releaseHeldPersist(
      index: number,
      outcome: Exclude<PersistBehavior, "hold">
    ): Promise<void> {
      const entry = held[index];
      if (!entry) {
        throw new Error(`no held persist at index ${index}`);
      }
      if (outcome === PersistBehavior.Ok) {
        entry.complete();
      } else {
        entry.fail();
      }
      await entry.promise.then(
        () => undefined,
        () => undefined
      );
    },
  };
}

function laneLogMessages(): string[] {
  return gatewayLog
    .getEntries()
    .filter((e) => e.tag === "agent-session-sync")
    .map((e) => e.message);
}

test("ISS-5347: a hydration during a db-host outage must not strand the durable cursor forever", async () => {
  gatewayLog.clear();
  const fixture = makeLaneFixture({
    componentRows: [
      { id: "c-a", last_seen_at: TS_A },
      { id: "c-b", last_seen_at: TS_B },
      { id: "c-c", last_seen_at: TS_C },
    ],
    seedDurable: {
      observedTopUpdatedAt: TS_B,
      observedIdsAtTopUpdatedAt: ["c-b"],
      deadLetteredIds: [],
    },
    sourceAvailable: (tick) => tick !== 0,
  });

  for (let i = 0; i < 4; i++) {
    await fixture.runTick();
  }

  const persisted = fixture.durableCursor();
  assert.ok(persisted, "the durable cursor row must still exist");
  assert.equal(
    persisted?.observedTopUpdatedAt,
    TS_C,
    `the durable cursor must reach the newest component (${TS_C}) once the db host returns; a value still at ${TS_B} means the outage stranded it permanently. Got ${persisted?.observedTopUpdatedAt}`
  );
  assert.deepEqual(
    persisted?.observedIdsAtTopUpdatedAt,
    ["c-c"],
    "the durable cursor must record the newest row's id alongside its timestamp"
  );
  assert.equal(
    fixture.lane.hasStaleDurableCursor,
    false,
    "once a persist has landed the lane must no longer report a stale durable cursor"
  );
});

test("ISS-5347: an advance with no durable persist available names itself instead of being swallowed", async () => {
  gatewayLog.clear();
  const fixture = makeLaneFixture({
    componentRows: [{ id: "c-a", last_seen_at: TS_A }],
    sourceAvailable: () => false,
  });

  await fixture.runTick();

  assert.equal(
    fixture.uploads.flat().length,
    1,
    "sanity: the lane still uploaded, which is what makes the silent case dangerous"
  );
  assert.equal(
    fixture.persistCalls.length,
    0,
    "sanity: nothing durable was written"
  );
  assert.equal(
    fixture.lane.hasStaleDurableCursor,
    true,
    "the lane must report that its in-memory keyset is ahead of the durable cursor"
  );
  const messages = laneLogMessages();
  assert.ok(
    messages.some((m) => m.includes("no durable persist available")),
    `expected the lane to name the absent durable persist, got: ${JSON.stringify(messages)}`
  );
});

test("ISS-5347: a REJECTED durable persist is named, and the lane resumes persisting when the write recovers", async () => {
  gatewayLog.clear();
  let failing = true;
  const fixture = makeLaneFixture({
    componentRows: [{ id: "c-a", last_seen_at: TS_A }],
    sourceAvailable: () => true,
    persistBehavior: () =>
      failing ? PersistBehavior.Reject : PersistBehavior.Ok,
  });

  await fixture.runTick();

  assert.equal(
    fixture.persistCalls.length,
    0,
    "sanity: the first persist rejected, so nothing was recorded"
  );
  assert.equal(
    fixture.lane.hasStaleDurableCursor,
    true,
    "a rejected persist must leave the lane reporting a stale durable cursor"
  );
  const afterFailure = laneLogMessages();
  assert.ok(
    afterFailure.some((m) => m.includes("durable cursor persist failed")),
    `a rejected persist must be logged, got: ${JSON.stringify(afterFailure)}`
  );

  failing = false;
  const uploadsBeforeRecovery = fixture.uploads.flat().length;
  for (let i = 0; i < 3; i++) {
    await fixture.runTick();
  }

  assert.equal(
    fixture.persistCalls.length > 0,
    true,
    "the lane must resume persisting once the durable write recovers, with no new component to advance past"
  );
  assert.equal(
    fixture.durableCursor()?.observedTopUpdatedAt,
    TS_A,
    "the recovered persist must record the position that never reached disk"
  );
  assert.deepEqual(
    fixture.durableCursor()?.observedIdsAtTopUpdatedAt,
    ["c-a"],
    "the re-driven position carries the same keyset id the failed write held"
  );
  assert.equal(
    fixture.lane.hasStaleDurableCursor,
    false,
    "a successful persist must clear the stale-cursor report"
  );
  assert.equal(
    fixture.uploads.flat().length,
    uploadsBeforeRecovery,
    "recovering the durable cursor must not re-upload components; only the position is re-written"
  );
});

test("ISS-5347: a restart resumes from the durable cursor instead of re-walking the inventory", async () => {
  gatewayLog.clear();
  const rows: AgentComponentCursorRow[] = [
    { id: "c-a", last_seen_at: TS_A },
    { id: "c-b", last_seen_at: TS_B },
  ];
  const first = makeLaneFixture({
    componentRows: rows,
    sourceAvailable: () => true,
  });

  for (let i = 0; i < 3; i++) {
    await first.runTick();
  }

  const persisted = first.durableCursor();
  assert.equal(
    persisted?.observedTopUpdatedAt,
    TS_B,
    "the durable cursor must record the last synced row so a restart resumes after it"
  );

  const resumed = makeLaneFixture({
    componentRows: rows,
    sourceAvailable: () => true,
    seedDurable: persisted as PersistedSyncState,
  });
  for (let i = 0; i < 2; i++) {
    await resumed.runTick();
  }

  assert.equal(
    resumed.uploads.flat().length,
    0,
    `a restart at a current durable cursor must upload nothing; re-uploaded ${JSON.stringify(resumed.uploads)}`
  );
});

test("ISS-5347: a source that returns between run entry and the cursor advance still persists in that tick", async () => {
  gatewayLog.clear();
  const fixture = makeLaneFixture({
    componentRows: [{ id: "c-a", last_seen_at: TS_A }],
    sourceAvailable: (_tick, getSourceCall) => getSourceCall > 0,
  });

  await fixture.runTick();

  assert.equal(
    fixture.uploads.flat().length,
    1,
    "sanity: the null run-entry source does not stop the lane reading and sending"
  );
  assert.equal(
    fixture.persistCalls.length,
    1,
    "the advance must use the LIVE source, not the null run-entry capture, so the write happens in this same tick"
  );
  assert.equal(
    fixture.durableCursor()?.observedTopUpdatedAt,
    TS_A,
    "the durable cursor must record the position reached in this tick"
  );
  assert.equal(
    fixture.lane.hasStaleDurableCursor,
    false,
    "a write that landed leaves nothing stale to report"
  );
});

test("ISS-5347: a target change with an unconsultable durable cursor must not reuse the prior target's keyset", async () => {
  gatewayLog.clear();
  const secondTarget = "target-durable-cursor-2";
  const secondKey = buildAgentComponentSyncSourceKey(secondTarget);
  const fixture = makeLaneFixture({
    componentRows: [
      { id: "c-a", last_seen_at: TS_A },
      { id: "c-b", last_seen_at: TS_B },
    ],
    sourceAvailable: () => false,
    computeTargetId: (tick) => (tick === 0 ? COMPUTE_TARGET : secondTarget),
  });

  await fixture.runTick();
  assert.deepEqual(
    fixture.reads.at(-1),
    { sinceTs: "", sinceId: "" },
    "sanity: the first target walked from epoch"
  );
  assert.equal(
    fixture.uploads.flat().length,
    2,
    "sanity: the first target uploaded both rows and advanced its in-memory keyset"
  );

  await fixture.runTick();

  assert.deepEqual(
    fixture.reads.at(-1),
    { sinceTs: "", sinceId: "" },
    `the new target must start from epoch, not from the previous target's keyset; reading after ${TS_B} would silently skip every component older than it`
  );
  assert.deepEqual(
    fixture.uploads.at(-1),
    ["c-a", "c-b"],
    "the new target must receive the rows the prior target's position would have skipped"
  );
  assert.equal(
    fixture.persistKeys.includes(secondKey),
    false,
    "nothing may be persisted under the new source key while the durable cursor is unreachable"
  );
});

test("ISS-5347: a persist that rejects after clearCursorState must not dirty the new identity", async () => {
  gatewayLog.clear();
  const fixture = makeLaneFixture({
    componentRows: [{ id: "c-a", last_seen_at: TS_A }],
    sourceAvailable: () => true,
    persistBehavior: () => PersistBehavior.Hold,
  });

  await fixture.runDrainOnly();

  fixture.lane.clearCursorState();
  assert.equal(
    fixture.lane.hasStaleDurableCursor,
    false,
    "sanity: clearing the cursor state clears the staleness report with it"
  );

  await fixture.releaseHeldPersist(0, PersistBehavior.Reject);

  assert.equal(
    fixture.lane.hasStaleDurableCursor,
    false,
    "a superseded attempt's failure must not report the CLEARED cursor as stale — that flag now describes a different identity"
  );
});

test("ISS-5347: a persist that succeeds after a newer one failed must not clear the newer failure", async () => {
  gatewayLog.clear();
  const fixture = makeLaneFixture({
    componentRows: [{ id: "c-a", last_seen_at: TS_A }],
    sourceAvailable: () => true,
    persistBehavior: (call) =>
      call === 0 ? PersistBehavior.Hold : PersistBehavior.Reject,
  });

  await fixture.runDrainOnly();
  fixture.addRow({ id: "c-c", last_seen_at: TS_C });
  await fixture.runTick();

  assert.equal(
    fixture.lane.hasStaleDurableCursor,
    true,
    "sanity: the newer write rejected, so the lane is ahead of disk"
  );

  await fixture.releaseHeldPersist(0, PersistBehavior.Ok);

  assert.equal(
    fixture.lane.hasStaleDurableCursor,
    true,
    `the superseded attempt's success only proves ${TS_A} landed; the lane is at ${TS_C} and is still ahead of disk`
  );
  assert.equal(
    fixture.durableCursor()?.observedTopUpdatedAt,
    TS_A,
    "sanity: only the superseded (older) position ever reached disk"
  );
});

const OFFSET_SPELLED_CURSOR = "2026-06-22T09:30:00-01:00";

test("ISS-11327: a durable cursor is adopted verbatim, never re-ranked on hydration", async () => {
  gatewayLog.clear();
  const fixture = makeLaneFixture({
    componentRows: [
      { id: "c-later", last_seen_at: "2026-06-22T12:00:00.000Z" },
    ],
    sourceAvailable: () => true,
    seedDurable: {
      observedTopUpdatedAt: OFFSET_SPELLED_CURSOR,
      observedIdsAtTopUpdatedAt: ["c-stopped-here"],
    } as PersistedSyncState,
  });

  await fixture.runTick();

  assert.equal(
    fixture.reads[0]?.sinceTs,
    OFFSET_SPELLED_CURSOR,
    "the stored position IS a ranking key; hydration must not fold it again"
  );
  assert.equal(
    fixture.reads[0]?.sinceId,
    "c-stopped-here",
    "the id half of the keyset position must be adopted unchanged"
  );
});

test("ISS-11327: the component cursor key retires every pre-ordering-change position", () => {
  assert.equal(AGENT_COMPONENT_SYNC_PAYLOAD_REVISION, "v4");
  const key = buildAgentComponentSyncSourceKey("target-1");
  assert.equal(key, "agent_components:v4:target-1");
  assert.notEqual(
    key,
    "agent_components:v3:target-1",
    "a v3 cursor must not be readable under the v4 key, or the old position survives"
  );
});
