import assert from "node:assert/strict";
import { test } from "vitest";
import {
  ACK_OMITTED_BACKOFF_MS,
  MAX_CONSECUTIVE_ACK_OMITTED,
  MAX_CONSECUTIVE_TRANSPORT_ERRORS,
  MAX_CONSECUTIVE_VALIDATION_FAILED,
  VALIDATION_FAILED_BACKOFF_MS,
} from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type { AgentSessionPayloadPreparer } from "../src/main/agent-sync/agent-session-sync-payload.js";
import { prepareAgentSessionPayload } from "../src/main/agent-sync/agent-session-sync-payload.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncProgress } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import { acceptedResult } from "./agent-session-sync-component-test-utils.js";
import { pumpSyncDrainTurn } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "bulk-drain-target";

const SERIALIZE_FAILURE_MESSAGE = "cannot serialize payload";

const MAX_SETTLE_TURNS = 500;

async function waitForSyncSettled(
  service: AgentSessionSyncService,
  predicate: (progress: AgentSessionSyncProgress) => boolean,
  label: string
): Promise<void> {
  for (let turn = 0; turn < MAX_SETTLE_TURNS; turn += 1) {
    if (predicate(service.getSyncProgress())) {
      return;
    }
    await pumpSyncDrainTurn();
  }
  throw new Error(
    `sync drain never settled after ${MAX_SETTLE_TURNS} turns waiting for: ${label} ` +
      `(last progress: ${JSON.stringify(service.getSyncProgress())})`
  );
}

function caughtUp(progress: AgentSessionSyncProgress): boolean {
  return (
    progress.caughtUp &&
    progress.pendingBackfillSessions === 0 &&
    progress.pendingIncrementalSessions === 0
  );
}

async function withMockedNow(
  body: (clock: { advance: (ms: number) => void }) => Promise<void>
): Promise<void> {
  const realNow = Date.now;
  let virtualNow = realNow();
  Date.now = () => virtualNow;
  try {
    await body({
      advance: (ms) => {
        virtualNow += ms;
      },
    });
  } finally {
    Date.now = realNow;
  }
}

function makeBulkSource(count: number): FakeSyncSource {
  const sessions: SyncedAgentSession[] = [];
  for (let i = 0; i < count; i++) {
    const minute = String(i % 60).padStart(2, "0");
    const hour = String(12 + Math.floor(i / 60)).padStart(2, "0");
    sessions.push(
      makeSyncedSession(`session-${i}`, `2026-06-08T${hour}:${minute}:00.000Z`)
    );
  }
  return new FakeSyncSource(sessions);
}

function rejectingSerializePreparer(
  poisonId: string
): AgentSessionPayloadPreparer {
  return (sessions, maxBytes) => {
    if (sessions.some((s) => s.externalSessionId === poisonId)) {
      return Promise.reject(new TypeError(SERIALIZE_FAILURE_MESSAGE));
    }
    return Promise.resolve(
      sessions.map((session) => prepareAgentSessionPayload(session, maxBytes))
    );
  };
}

function makeIdleBulkSession(
  id: string,
  updatedAt: string
): SyncedAgentSession {
  return {
    externalSessionId: id,
    status: "active",
    harness: "codex",
    cwd: `/workspace/${id}`,
    startedAt: "2026-06-08T12:00:00.000Z",
    updatedAt,
    agents: [],
    events: [
      {
        externalEventId: `${id}-session-start`,
        eventType: "SessionStart",
        createdAt: "2026-06-08T12:00:00.000Z",
      },
    ],
    tokenUsageByModel: [],
  };
}

test("FEA-4375: a multi-batch corpus drains to completion from a single start (no 5s wait per batch)", async () => {
  const source = makeBulkSource(30);
  const sentIds = new Set<string>();
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async (batch) => {
      for (const session of batch.sessions) {
        sentIds.add(session.externalSessionId);
      }
      return { accepted: true };
    },
  });

  service.start();
  await waitForSyncSettled(service, caughtUp, "30-session corpus caught up");
  service.stop();

  assert.equal(sentIds.size, 30, "every session in the corpus was uploaded");
  assert.equal(service.getSyncProgress().deadLetteredSessions, 0);
});

test("ISS-5085: a ready multi-batch incremental backlog drains without 30s pauses", async () => {
  const source = makeBulkSource(30);
  const sourceKey = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);
  source.seedSyncState(sourceKey, {
    observedTopUpdatedAt: "2026-06-08T11:59:00.000Z",
    observedIdsAtTopUpdatedAt: [],
  });
  const sentIds = new Set<string>();
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async (batch) => {
      for (const session of batch.sessions) {
        sentIds.add(session.externalSessionId);
      }
      return { accepted: true };
    },
  });

  await withMockedNow(async () => {
    service.start();
    await waitForSyncSettled(
      service,
      caughtUp,
      "30-session incremental backlog caught up"
    );
  });
  service.stop();

  assert.equal(sentIds.size, 30, "every ready incremental row was uploaded");
});

test("FEA-4375: the session-only self-continue drain does NOT re-enter the component lane per session batch", async () => {
  const source = makeBulkSource(30);
  const sentIds = new Set<string>();
  let componentLaneEntries = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async (batch) => {
      for (const session of batch.sessions) {
        sentIds.add(session.externalSessionId);
      }
      return { accepted: true };
    },
    listComponentCursorRows: async () => {
      componentLaneEntries += 1;
      throw new Error("component-lane cursor read failed");
    },
    loadComponentRows: async () => [],
    sendComponents: async () => acceptedResult(),
  });

  service.start();
  await waitForSyncSettled(service, caughtUp, "30-session corpus caught up");
  service.stop();

  assert.equal(sentIds.size, 30, "every session drained from the single start");
  assert.ok(
    componentLaneEntries <= 2,
    `component lane entered ${componentLaneEntries} times — the session-only self-continue must not re-enter it per session batch (expected <= 2, one real syncOnce tick)`
  );
});

test("FEA-4375: a poison session mid-corpus is dead-lettered and its neighbors still drain", async () => {
  const source = makeBulkSource(15);
  const poisonId = "session-7";
  const sentIds = new Set<string>();
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    preparePayloads: rejectingSerializePreparer(poisonId),
    sendBatch: async (batch) => {
      for (const session of batch.sessions) {
        sentIds.add(session.externalSessionId);
      }
      return { accepted: true };
    },
  });

  service.start();
  await waitForSyncSettled(
    service,
    (progress) => caughtUp(progress) && progress.deadLetteredSessions === 1,
    "14 healthy synced + 1 poison dead-lettered"
  );
  const progress = service.getSyncProgress();
  service.stop();

  assert.ok(
    !sentIds.has(poisonId),
    "the poison session was never accepted for upload"
  );
  assert.equal(
    sentIds.size,
    14,
    "all 14 healthy sessions drained past the poison one"
  );
  assert.equal(
    progress.deadLetteredSessions,
    1,
    "exactly the poison session was dead-lettered"
  );
});

test("FEA-4375: a persistently-failing send is bounded-retried then dead-lettered, and the queue drains", async () => {
  const flakyId = "solo-flaky";
  const source = new FakeSyncSource([
    makeSyncedSession(flakyId, "2026-06-08T12:00:00.000Z"),
  ]);
  let attempts = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async () => {
      attempts += 1;
      throw new Error(`socket drop (attempt ${attempts})`);
    },
  });

  service.start();
  for (
    let tick = 0;
    tick <= MAX_CONSECUTIVE_TRANSPORT_ERRORS + 2 &&
    service.getSyncProgress().deadLetteredSessions === 0;
    tick++
  ) {
    service.refresh();
    await pumpSyncDrainTurn();
  }
  await waitForSyncSettled(
    service,
    (progress) =>
      progress.deadLetteredSessions === 1 &&
      progress.pendingBackfillSessions === 0,
    "the flaky session dead-lettered and the queue drained"
  );
  const progress = service.getSyncProgress();
  service.stop();

  assert.ok(
    attempts >= MAX_CONSECUTIVE_TRANSPORT_ERRORS,
    "the transient failure was retried up to the bounded budget before dead-letter"
  );
  assert.equal(
    progress.deadLetteredSessions,
    1,
    "the persistently-failing session dead-lettered (bounded, not infinite)"
  );
});

test("FEA-4375: validation_failed dead-letters only the rejected row and keeps healthy neighbors draining", async () => {
  const source = makeBulkSource(6);
  const badId = "session-2";
  const acceptedIds = new Set<string>();
  const rejectedEnvelopeSizes: number[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async (batch) => {
      const ids = batch.sessions.map((s) => s.externalSessionId);
      if (ids.includes(badId)) {
        rejectedEnvelopeSizes.push(ids.length);
        return {
          accepted: false,
          reason: DesktopAgentSessionsAckReason.ValidationFailed,
        };
      }
      for (const id of ids) {
        acceptedIds.add(id);
      }
      return { accepted: true };
    },
  });

  await withMockedNow(async ({ advance }) => {
    service.start();
    let settled = false;
    for (let tick = 0; tick < 20; tick += 1) {
      await pumpSyncDrainTurn();
      const progress = service.getSyncProgress();
      if (caughtUp(progress) && progress.deadLetteredSessions === 1) {
        settled = true;
        break;
      }
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
    }
    assert.ok(
      settled,
      `bisection never settled: ${JSON.stringify(service.getSyncProgress())}`
    );
  });
  const progress = service.getSyncProgress();
  service.stop();

  assert.ok(
    !acceptedIds.has(badId),
    "the malformed row was never accepted by the server"
  );
  assert.equal(
    acceptedIds.size,
    5,
    "all healthy neighbors still synced around the rejected row"
  );
  assert.equal(
    progress.deadLetteredSessions,
    1,
    "only the single malformed row dead-lettered"
  );
  assert.ok(
    rejectedEnvelopeSizes.filter((size) => size === 1).length >=
      MAX_CONSECUTIVE_VALIDATION_FAILED,
    "the bad row was retried alone until it spent its own validation budget"
  );
});

test("FEA-4375 / goal stage 2: rows the server keeps omitting from the ack echo dead-letter on a bounded budget while their neighbors drain", async () => {
  const source = makeBulkSource(6);
  const poisonIds = new Set(["session-0", "session-1", "session-2"]);
  const acceptedIds = new Set<string>();
  let omissionPasses = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async (batch) => {
      const ids = batch.sessions.map((s) => s.externalSessionId);
      const confirmed = ids.filter((id) => !poisonIds.has(id));
      if (confirmed.length < ids.length) {
        omissionPasses += 1;
      }
      for (const id of confirmed) {
        acceptedIds.add(id);
      }
      return { accepted: true, acceptedSessionIds: confirmed };
    },
  });

  await withMockedNow(async ({ advance }) => {
    service.start();
    let settled = false;
    for (let tick = 0; tick < 30; tick += 1) {
      await pumpSyncDrainTurn();
      const progress = service.getSyncProgress();
      if (caughtUp(progress) && progress.deadLetteredSessions === 3) {
        settled = true;
        break;
      }
      advance(ACK_OMITTED_BACKOFF_MS + 1);
      service.refresh();
    }
    assert.ok(
      settled,
      `ack-omitted dead-letter drain never settled: ${JSON.stringify(service.getSyncProgress())}`
    );
  });
  const progress = service.getSyncProgress();
  service.stop();

  assert.deepEqual(
    [...acceptedIds].sort(),
    ["session-3", "session-4", "session-5"],
    "exactly the healthy neighbors synced (first pass); no omitted row was ever cleared"
  );
  assert.equal(
    progress.deadLetteredSessions,
    3,
    "the persistently-omitted rows dead-lettered after their ack_omitted budget"
  );
  assert.ok(
    omissionPasses >= MAX_CONSECUTIVE_ACK_OMITTED,
    "the omitted rows were re-sent up to their bounded ack_omitted budget before dead-letter"
  );
});

test("FEA-4375: progress reflects processed + dead-lettered against the total", async () => {
  const source = makeBulkSource(9);
  const poisonId = "session-4";
  const sentIds = new Set<string>();
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    preparePayloads: rejectingSerializePreparer(poisonId),
    sendBatch: async (batch) => {
      for (const session of batch.sessions) {
        sentIds.add(session.externalSessionId);
      }
      return { accepted: true };
    },
  });

  service.start();
  await waitForSyncSettled(
    service,
    (progress) => caughtUp(progress) && progress.deadLetteredSessions === 1,
    "8 synced + 1 dead-lettered accounts for the 9-session corpus"
  );
  const progress = service.getSyncProgress();
  service.stop();

  assert.equal(sentIds.size, 8);
  assert.equal(progress.deadLetteredSessions, 1);
});

test("FEA-4375: a corpus dominated by idle/phantom rows still drains from a single start", async () => {
  const sessions: SyncedAgentSession[] = [];
  const substantiveIds: string[] = [];
  for (let i = 0; i < 24; i++) {
    const minute = String(i % 60).padStart(2, "0");
    const updatedAt = `2026-06-08T12:${minute}:00.000Z`;
    if (i % 4 === 0) {
      const id = `substantive-${i}`;
      substantiveIds.push(id);
      sessions.push(makeSyncedSession(id, updatedAt));
    } else {
      sessions.push(makeIdleBulkSession(`idle-${i}`, updatedAt));
    }
  }
  const source = new FakeSyncSource(sessions);
  const sentIds = new Set<string>();
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: async (batch) => {
      for (const session of batch.sessions) {
        sentIds.add(session.externalSessionId);
      }
      return { accepted: true };
    },
  });

  service.start();
  await waitForSyncSettled(
    service,
    (progress) => caughtUp(progress) && progress.deadLetteredSessions === 0,
    "idle-dominated corpus fully drained (only substantive rows uploaded)"
  );
  service.stop();

  assert.deepEqual(
    [...sentIds].sort(),
    [...substantiveIds].sort(),
    "exactly the substantive sessions were uploaded"
  );
});
