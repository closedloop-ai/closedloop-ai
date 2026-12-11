import assert from "node:assert/strict";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type { SessionDispositionDeps } from "../src/main/agent-sync/agent-session-sync-dispositions.js";
import { withholdNonUploadableCandidates } from "../src/main/agent-sync/agent-session-sync-dispositions.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  flushAgentSessionSync,
  pumpSyncDrainTurn,
  settleSelfContinuedDrain,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "idle-withhold-target";
const SOURCE_KEY = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);
const EXTRA_IDLE_TURNS = 20;
const RECONCILE_TICKS = 5;
const MAX_PUMP_TURNS = 200;

function makeIdleSession(id: string, updatedAt: string): SyncedAgentSession {
  return {
    externalSessionId: id,
    status: "active",
    harness: "codex",
    cwd: `/workspace/${id}`,
    startedAt: "2026-08-19T12:00:00.000Z",
    updatedAt,
    agents: [],
    events: [
      {
        externalEventId: `${id}-session-start`,
        eventType: "SessionStart",
        createdAt: "2026-08-19T12:00:00.000Z",
      },
    ],
    tokenUsageByModel: [],
  };
}

function makeService(
  source: FakeSyncSource,
  sentIds: string[]
): AgentSessionSyncService {
  return new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: (batch) => {
      for (const session of batch.sessions) {
        sentIds.push(session.externalSessionId);
      }
      return Promise.resolve({ accepted: true });
    },
  });
}

function hydrationCount(source: FakeSyncSource, id: string): number {
  return source.loadSyncedSessionIds.filter((ids) => ids.includes(id)).length;
}

async function pumpUntil(
  predicate: () => boolean,
  label: string
): Promise<void> {
  for (let turn = 0; turn < MAX_PUMP_TURNS; turn += 1) {
    if (predicate()) {
      return;
    }
    await pumpSyncDrainTurn();
  }
  throw new Error(`never observed within ${MAX_PUMP_TURNS} turns: ${label}`);
}

function recordingDeps(): SessionDispositionDeps & {
  withheld: string[];
  parkCalls: number;
  dequeued: string[];
} {
  const withheld: string[] = [];
  const dequeued: string[] = [];
  const deps = {
    withheld,
    dequeued,
    parkCalls: 0,
    nextRetryAfterMs: new Map<string, number>(),
    noteSentinelDeferred: () => undefined,
    clearFailureStateForId: () => undefined,
    markDeadLettered: () => undefined,
    dequeue: (_mode: AgentSessionSyncMode, ids: string[]) => {
      dequeued.push(...ids);
    },
    queueSizes: () => ({ incremental: 0, backfill: 0, deadLettered: 0 }),
    logWarn: () => undefined,
    logInfo: () => undefined,
    emitDeadLetterTelemetry: () => undefined,
    persistCursorIfCaughtUp: () => undefined,
    scheduleImmediateDrainIfReadyWorkRemains: () => undefined,
    isTracked: () => false,
    feedIntoBackfillQueue: () => 0,
    onDurableWorkQueued: () => undefined,
    parkForeignOutboxRows: () => {
      deps.parkCalls += 1;
    },
    markOutboxWithheld: (ids: string[]) => {
      withheld.push(...ids);
    },
    isCurrentSourceState: () => true,
    readSourceKey: () => SOURCE_KEY,
  };
  return deps;
}

test("ISS-7246 (cr-60883): a foreign-owned phantom is parked, never withheld under the wrong key", () => {
  const foreignPhantom = {
    ...makeIdleSession("foreign-phantom", "2026-08-19T12:05:00.000Z"),
    userId: "user-other",
    organizationId: "org-other",
  };
  const ownPhantom = makeIdleSession("own-phantom", "2026-08-19T12:06:00.000Z");
  const deps = recordingDeps();

  const retained = withholdNonUploadableCandidates(
    {
      syncMode: AgentSessionSyncMode.Backfill,
      sessions: [foreignPhantom, ownPhantom],
      identity: { userId: "user-mine", organizationId: "org-mine" },
    },
    deps
  );

  assert.deepEqual(retained, [], "neither session is uploadable");
  assert.deepEqual(
    deps.withheld,
    ["own-phantom"],
    "only the session this identity owns is marked withheld"
  );
  assert.equal(
    deps.parkCalls,
    1,
    "the foreign-owned phantom is parked instead"
  );
  assert.deepEqual(
    [...deps.dequeued].sort(),
    ["foreign-phantom", "own-phantom"],
    "both still leave the in-memory queues"
  );
});

test("ISS-7246: an idle session's outbox row is durably withheld, not left pending", async () => {
  const source = new FakeSyncSource([
    makeIdleSession("phantom", "2026-08-19T12:05:00.000Z"),
    makeSyncedSession("real", "2026-08-19T12:06:00.000Z"),
  ]);
  const sentIds: string[] = [];
  const service = makeService(source, sentIds);

  service.start();
  await settleSelfContinuedDrain(service);
  assert.equal(
    service.getSyncProgress().deliveredSessions,
    1,
    "the withheld session left the queue without being credited as delivered"
  );
  service.stop();

  assert.deepEqual(sentIds, ["real"], "only the substantive session uploaded");
  assert.deepEqual(
    source.withheldOutboxIds(SOURCE_KEY),
    ["phantom"],
    "the idle session's row is durably withheld"
  );
  assert.deepEqual(
    source.pendingOutboxIds(SOURCE_KEY),
    [],
    "nothing is still owed — the acked row was cleared and the idle row is not pending"
  );
  assert.equal(
    service.getSyncProgress().deadLetteredSessions,
    0,
    "withholding is not dead-lettering — the session must stay eligible for a later, legitimate sync"
  );
});

test("ISS-7246: the idle-tick outbox reconciliation no longer re-arms a withheld session", async () => {
  const source = new FakeSyncSource([
    makeIdleSession("phantom", "2026-08-19T12:05:00.000Z"),
  ]);
  const service = makeService(source, []);

  service.start();
  await settleSelfContinuedDrain(service);
  for (let tick = 0; tick < RECONCILE_TICKS; tick += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
  service.stop();

  assert.equal(
    hydrationCount(source, "phantom"),
    1,
    "the withheld session was hydrated exactly once — a re-queue loop would hydrate it again on every idle tick"
  );
  const progress = service.getSyncProgress();
  assert.equal(progress.pendingBackfillSessions, 0);
  assert.equal(progress.pendingIncrementalSessions, 0);
});

test("ISS-7246: a withheld session uploads once it gains substantive activity", async () => {
  const source = new FakeSyncSource([
    makeIdleSession("phantom", "2026-08-19T12:05:00.000Z"),
  ]);
  const sentIds: string[] = [];
  const service = makeService(source, sentIds);

  service.start();
  await settleSelfContinuedDrain(service);
  assert.deepEqual(
    source.withheldOutboxIds(SOURCE_KEY),
    ["phantom"],
    "precondition: the session is withheld"
  );

  source.upsert(makeSyncedSession("phantom", "2026-08-19T12:30:00.000Z"));
  service.refresh();
  await pumpUntil(
    () => sentIds.length > 0,
    "the re-pended session reached the wire"
  );
  service.stop();

  assert.deepEqual(
    sentIds,
    ["phantom"],
    "the now-substantive session uploaded"
  );
  assert.deepEqual(
    source.withheldOutboxIds(SOURCE_KEY),
    [],
    "its row left the withheld set"
  );
  assert.deepEqual(
    source.pendingOutboxIds(SOURCE_KEY),
    [],
    "and was cleared by the verified ack"
  );
});

test("ISS-7246: a still-idle bump re-judges the session once and withholds it again", async () => {
  const source = new FakeSyncSource([
    makeIdleSession("phantom", "2026-08-19T12:05:00.000Z"),
  ]);
  const sentIds: string[] = [];
  const service = makeService(source, sentIds);

  service.start();
  await settleSelfContinuedDrain(service);

  source.upsert(makeIdleSession("phantom", "2026-08-19T12:31:00.000Z"));
  service.refresh();
  await pumpUntil(
    () => hydrationCount(source, "phantom") === 2,
    "the bumped session was re-judged once"
  );
  for (let turn = 0; turn < EXTRA_IDLE_TURNS; turn += 1) {
    await pumpSyncDrainTurn();
  }
  service.stop();

  assert.deepEqual(
    sentIds,
    [],
    "an unsubstantive session still does not upload"
  );
  assert.deepEqual(
    source.withheldOutboxIds(SOURCE_KEY),
    ["phantom"],
    "it settles back to withheld"
  );
  assert.equal(
    hydrationCount(source, "phantom"),
    2,
    "hydrated once per real bump — not once per idle tick"
  );
});

test("ISS-5801: an invocation-only session uploads instead of being withheld", async () => {
  const source = new FakeSyncSource([
    {
      ...makeIdleSession("slash-only", "2026-08-19T12:05:00.000Z"),
      componentInvocationCount: 2,
    },
  ]);
  const sentIds: string[] = [];
  const service = makeService(source, sentIds);

  service.start();
  await settleSelfContinuedDrain(service);
  service.stop();

  assert.deepEqual(
    sentIds,
    ["slash-only"],
    "the invocation-only session uploaded"
  );
  assert.deepEqual(
    source.withheldOutboxIds(SOURCE_KEY),
    [],
    "nothing was withheld"
  );
});

test("ISS-5801: a withheld session uploads once its invocation set materializes", async () => {
  const source = new FakeSyncSource([
    makeIdleSession("phantom", "2026-08-19T12:05:00.000Z"),
  ]);
  const sentIds: string[] = [];
  const service = makeService(source, sentIds);

  service.start();
  await settleSelfContinuedDrain(service);
  assert.deepEqual(
    source.withheldOutboxIds(SOURCE_KEY),
    ["phantom"],
    "precondition: the session is withheld"
  );

  source.upsert({
    ...makeIdleSession("phantom", "2026-08-19T12:30:00.000Z"),
    componentInvocationCount: 1,
  });
  service.refresh();
  await pumpUntil(
    () => sentIds.length > 0,
    "the now-substantive session reached the wire"
  );
  service.stop();

  assert.deepEqual(sentIds, ["phantom"], "the session uploaded");
  assert.deepEqual(source.withheldOutboxIds(SOURCE_KEY), []);
});

test("ISS-7246: a cold-start corpus re-walk leaves withheld rows withheld", async () => {
  const source = new FakeSyncSource([
    makeIdleSession("phantom", "2026-08-19T12:05:00.000Z"),
  ]);
  const firstRun = makeService(source, []);
  firstRun.start();
  await settleSelfContinuedDrain(firstRun);
  firstRun.stop();

  const sentIds: string[] = [];
  const secondRun = makeService(source, sentIds);
  secondRun.start();
  await settleSelfContinuedDrain(secondRun);
  secondRun.stop();

  assert.deepEqual(sentIds, [], "the re-walk uploaded nothing");
  assert.deepEqual(
    source.withheldOutboxIds(SOURCE_KEY),
    ["phantom"],
    "the row is still withheld after a cold start"
  );
  assert.deepEqual(source.pendingOutboxIds(SOURCE_KEY), []);
});
