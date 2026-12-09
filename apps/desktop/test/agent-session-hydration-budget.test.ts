import assert from "node:assert/strict";
import { test } from "vitest";
import { hydrateWithinByteBudget } from "../src/main/agent-sync/agent-session-hydration-budget.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { SESSION_HYDRATION_SLICE_SIZE } from "../src/main/agent-sync/agent-session-sync-limits.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import type { DesktopAgentSessionsAck } from "../src/main/cloud/cloud-protocol.js";
import {
  flushAgentSessionSync,
  makeService,
  makeServiceWithIdentity,
  ResettingSyncSource,
} from "./agent-session-sync-service-fixtures.js";
import { deferred } from "./deferred.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

function session(id: string, padBytes: number): SyncedAgentSession {
  return {
    externalSessionId: id,
    summary: "x".repeat(padBytes),
  } as unknown as SyncedAgentSession;
}

function idsFor(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `s${index}`);
}

test("stops hydrating once the byte budget is reached, deferring the rest", async () => {
  const loadedSlices: string[][] = [];
  const result = await hydrateWithinByteBudget(
    idsFor(50),
    (sliceIds) => {
      loadedSlices.push(sliceIds);
      return sliceIds.map((id) => session(id, 10_000));
    },
    { byteBudget: 50_000, sliceSize: 2 }
  );

  assert.ok(
    result.sessions.length < 50,
    "budget must stop short of the full admitted set"
  );
  assert.ok(
    result.hydratedBytes >= 50_000,
    "stops only once the budget is met"
  );
  assert.equal(
    result.attemptedIds.length,
    result.sessions.length,
    "attempted ids track what was actually loaded"
  );
  assert.equal(
    result.attemptedIds.length + result.deferredIds.length,
    50,
    "every admitted id is either attempted or deferred"
  );
  const loadedCount = loadedSlices.flat().length;
  assert.ok(
    loadedCount < 50,
    `budget must prevent loading every candidate (loaded ${loadedCount})`
  );
});

test("deferred ids are never reported as attempted (they must not dead-letter)", async () => {
  const result = await hydrateWithinByteBudget(
    idsFor(20),
    (sliceIds) => sliceIds.map((id) => session(id, 40_000)),
    { byteBudget: 50_000, sliceSize: 1 }
  );

  assert.ok(result.deferredIds.length > 0, "some ids must be deferred");
  for (const deferred of result.deferredIds) {
    assert.ok(
      !result.attemptedIds.includes(deferred),
      `deferred id ${deferred} must not appear in attemptedIds — the caller ` +
        "dead-letters unhydratable attempted ids"
    );
  }
});

test("always hydrates the first slice so one over-budget session still ships", async () => {
  const result = await hydrateWithinByteBudget(
    idsFor(5),
    (sliceIds) => sliceIds.map((id) => session(id, 500_000)),
    { byteBudget: 1000, sliceSize: 1 }
  );

  assert.equal(result.sessions.length, 1, "the lone huge session is hydrated");
  assert.deepEqual(result.attemptedIds, ["s0"]);
  assert.ok(
    result.hydratedBytes > 1000,
    "progress is preserved even past the budget"
  );
});

test("the first-slice escape hatch is SLICE_SIZE sessions wide, not one", async () => {
  const perSessionBytes = 500_000;
  const result = await hydrateWithinByteBudget(
    idsFor(SESSION_HYDRATION_SLICE_SIZE * 3),
    (sliceIds) => sliceIds.map((id) => session(id, perSessionBytes)),
    { byteBudget: 1000, sliceSize: SESSION_HYDRATION_SLICE_SIZE }
  );

  assert.equal(
    result.sessions.length,
    SESSION_HYDRATION_SLICE_SIZE,
    "a whole slice is hydrated before the budget can stop it"
  );
  assert.ok(
    result.hydratedBytes >= perSessionBytes * SESSION_HYDRATION_SLICE_SIZE,
    `the unbudgeted first load is ~${SESSION_HYDRATION_SLICE_SIZE}x one session, ` +
      `not 1x — got ${result.hydratedBytes} bytes for a 1000-byte budget`
  );
  assert.equal(
    result.deferredIds.length,
    SESSION_HYDRATION_SLICE_SIZE * 2,
    "everything past the first slice is deferred, not loaded"
  );
});

test("hydrates every candidate when the whole set fits the budget", async () => {
  const result = await hydrateWithinByteBudget(
    idsFor(30),
    (sliceIds) => sliceIds.map((id) => session(id, 100)),
    { byteBudget: 2_097_152, sliceSize: 5 }
  );

  assert.equal(result.sessions.length, 30, "small sessions all fit");
  assert.deepEqual(
    result.deferredIds,
    [],
    "nothing deferred when under budget"
  );
});

test("a slice that hydrates nothing still records its ids as attempted", async () => {
  const result = await hydrateWithinByteBudget(idsFor(3), () => [], {
    byteBudget: 2_097_152,
    sliceSize: 1,
  });

  assert.deepEqual(result.attemptedIds, ["s0", "s1", "s2"]);
  assert.equal(result.sessions.length, 0);
  assert.deepEqual(result.deferredIds, []);
});

test("the sync service hydrates through the byte budget, not in one unbounded load", async () => {
  const admittedCount = SESSION_HYDRATION_SLICE_SIZE * 2 + 2;
  const source = new FakeSyncSource(
    Array.from({ length: admittedCount }, (_, index) =>
      makeSyncedSession(
        `session-${index}`,
        `2026-06-08T12:00:${String(index).padStart(2, "0")}.000Z`
      )
    )
  );
  const service = makeService(source, async () => ({ accepted: true }));

  service.start();
  await flushAgentSessionSync();
  service.stop();

  const loads = source.loadSyncedSessionIds;
  assert.ok(loads.length > 0, "the sync path must have hydrated something");
  const oversizedLoad = loads.find(
    (ids) => ids.length > SESSION_HYDRATION_SLICE_SIZE
  );
  assert.equal(
    oversizedLoad,
    undefined,
    `every hydrate must be slice-bounded to ${SESSION_HYDRATION_SLICE_SIZE}; ` +
      `got a load of ${oversizedLoad?.length} ids, which is the unbounded ` +
      "whole-admitted-set load this bound replaced"
  );
  const hydratedIds = loads.flat();
  assert.ok(
    hydratedIds.length > SESSION_HYDRATION_SLICE_SIZE,
    "more candidates than one slice must have been admitted, or the " +
      "slice bound is not actually being exercised"
  );
});

test("ISS-5988 (codex-connector P2): a PARTIAL hydration dead-letters only the missing id, and its healthy siblings still ship", async () => {
  const TARGET = "target-partial-hydration";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new ResettingSyncSource([
    makeSyncedSession("ghost", "2026-06-08T12:03:00.000Z"),
    makeSyncedSession("keep-a", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("keep-b", "2026-06-08T12:01:00.000Z"),
  ]);
  source.onLoad = () => {
    source.deleteSession("ghost");
  };
  const sent: string[][] = [];
  const heldSend = deferred<DesktopAgentSessionsAck>();
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(batch.sessions.map((s) => s.externalSessionId));
      return heldSend.promise;
    },
    TARGET
  );

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.deepEqual(
    sent,
    [["keep-a", "keep-b"]],
    "the hydrated siblings ship in one still-unacked batch; only the absent id is dropped"
  );
  const ghostOutbox = [...source.outbox.values()].find(
    (row) => row.sourceKey === key && row.id === "ghost"
  );
  assert.equal(
    ghostOutbox?.status,
    "dead_lettered",
    "the id missing from a PARTIAL hydration is dead-lettered in the same pass, not left queued"
  );
  assert.equal(
    ghostOutbox?.reason,
    "unhydratable",
    "the reason is `unhydratable`"
  );
  const ghostLoads = source.loadSyncedSessionIds.filter((ids) =>
    ids.includes("ghost")
  ).length;
  assert.equal(
    ghostLoads,
    1,
    `the absent id is hydrated once and then dropped, saw ${ghostLoads} load(s)`
  );
  heldSend.resolve({ accepted: true });
});

test("ISS-5988 (codex-connector P2): budget-DEFERRED ids are never dead-lettered — a deferral is not an absence", async () => {
  const perSessionEvents = Array.from({ length: 1400 }, (_, index) => ({
    externalEventId: `pad-${index}`,
    eventType: "ToolUse",
    toolName: "Read",
    createdAt: "2026-06-08T12:00:00.000Z",
  }));
  const admittedCount = SESSION_HYDRATION_SLICE_SIZE * 5;
  const TARGET = "target-deferred-not-dropped";
  const source = new FakeSyncSource(
    Array.from({ length: admittedCount }, (_, index) =>
      makeSyncedSession(
        `session-${String(index).padStart(2, "0")}`,
        `2026-06-08T12:00:${String(index).padStart(2, "0")}.000Z`,
        perSessionEvents
      )
    )
  );
  const heldSend = deferred<DesktopAgentSessionsAck>();
  const service = makeServiceWithIdentity(
    source,
    () => heldSend.promise,
    TARGET
  );

  service.start();
  await flushAgentSessionSync();
  service.stop();

  const hydratedIds = new Set(source.loadSyncedSessionIds.flat());
  assert.ok(
    hydratedIds.size < admittedCount,
    `the byte budget must have deferred some admitted ids (hydrated ${hydratedIds.size}/${admittedCount})`
  );
  assert.deepEqual(
    source.findExistingSessionIdCalls,
    [],
    "a budget-deferred id must never be handed to the absence probe — it was " +
      "never attempted, so its non-return needs no explaining"
  );
  const deadLettered = [...source.outbox.values()].filter(
    (row) => row.status === "dead_lettered"
  );
  assert.deepEqual(
    deadLettered.map((row) => row.id).toSorted(),
    [],
    "a budget-deferred id was never loaded and must not be dead-lettered as unhydratable"
  );
  heldSend.resolve({ accepted: true });
});
