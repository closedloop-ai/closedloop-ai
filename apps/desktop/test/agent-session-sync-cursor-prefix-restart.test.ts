import assert from "node:assert/strict";
import { test } from "vitest";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import {
  detectCursorStall,
  type SyncLaneBurndown,
  SyncLaneDrainState,
  SyncLaneId,
} from "../src/shared/sync-burndown-contract.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "cursor-prefix-target";
const SOURCE_KEY = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);

const SETTLED_ID = "settled-000";
const SETTLED_AT = "2026-08-25T21:00:00.000Z";
const PINNED_ID = "pinned-001";
const PINNED_AT = "2026-08-25T21:05:00.000Z";
const LIVE_PREFIX = "live-";
const LIVE_COUNT = 6;

const MAX_TICKS = 40;

function liveIdAt(index: number): string {
  return `${LIVE_PREFIX}${String(index).padStart(3, "0")}`;
}

function liveStampAt(index: number): string {
  return `2026-08-25T21:${String(10 + index).padStart(2, "0")}:00.000Z`;
}

async function pumpOneTurn(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

async function drive(
  service: AgentSessionSyncService,
  awaited: string,
  isDone: () => boolean
): Promise<void> {
  for (let tick = 0; tick < MAX_TICKS; tick += 1) {
    service.refresh();
    await service.whenSessionSyncSettled();
    await pumpOneTurn();
    if (isDone()) {
      return;
    }
  }
  throw new Error(
    `drive: ${awaited} did not happen within ${MAX_TICKS} ticks. Failing here rather than falling through, so no later assertion reads stale state and passes.`
  );
}

function laneAt(
  durableCursorValue: string | null,
  workCompletedSincePrevious: number
): SyncLaneBurndown {
  return {
    lane: SyncLaneId.SessionMetadata,
    state: SyncLaneDrainState.Draining,
    itemsRemaining: 1,
    itemsRemainingIsLowerBound: false,
    readyItemsRemaining: 0,
    unmeasuredRows: 0,
    bytesRemaining: null,
    chunksRemaining: null,
    deadLetteredCount: 0,
    deadLetteredBasis: "queue_status_count",
    oldestPendingSinceIso: PINNED_AT,
    oldestPendingBasis: "enqueued_at",
    oldestPendingAgeMs: 60_000,
    tracksDurableCursor: true,
    durableCursorValue,
    durableCursorWrittenAtIso: "2026-08-25T21:20:00.000Z",
    durableCursorAgeMs: 60_000,
    workCompletedSincePrevious,
    bytesSentSincePrevious: null,
    queueRowsClearedSincePrevious: null,
  } as SyncLaneBurndown;
}

test("ISS-8041: the durable cursor climbs to the pinned row while it is still queued, and a restart re-selects it", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession(SETTLED_ID, SETTLED_AT),
  ]);
  const acceptedIds = new Set<string>();
  let liveCreated = 0;
  let liveChurnEnabled = false;
  let pinnedAttempts = 0;

  function buildService(): AgentSessionSyncService {
    return new AgentSessionSyncService({
      isHttpReady: () => true,
      getSource: () => source,
      getSyncComputeTargetId: () => COMPUTE_TARGET,
      sendBatch: (batch) => {
        const ids = batch.sessions.map((session) => session.externalSessionId);
        if (ids.includes(PINNED_ID)) {
          pinnedAttempts += 1;
          return Promise.resolve({
            accepted: false as const,
            reason: DesktopAgentSessionsAckReason.IngestionFailed,
          });
        }
        for (const id of ids) {
          acceptedIds.add(id);
        }
        if (liveChurnEnabled && liveCreated < LIVE_COUNT) {
          liveCreated += 1;
          source.upsert(
            makeSyncedSession(liveIdAt(liveCreated), liveStampAt(liveCreated))
          );
        }
        return Promise.resolve({ accepted: true as const });
      },
    });
  }

  const service = buildService();
  try {
    service.start();
    await drive(service, "the first session acked", () =>
      acceptedIds.has(SETTLED_ID)
    );
    assert.ok(acceptedIds.has(SETTLED_ID), "the first session acked");
    const settledCursor =
      source.advanceCalls.at(-1)?.state.observedTopUpdatedAt;
    assert.equal(
      settledCursor,
      SETTLED_AT,
      "the drained lane recorded its watermark"
    );

    source.upsert(makeSyncedSession(PINNED_ID, PINNED_AT));
    await drive(
      service,
      "the pinned session was attempted",
      () => pinnedAttempts > 0
    );
    assert.ok(
      pinnedAttempts > 0,
      "the pinned session was attempted and refused"
    );

    liveChurnEnabled = true;
    source.upsert(makeSyncedSession(liveIdAt(0), liveStampAt(0)));
    await drive(
      service,
      "every live session acked",
      () => acceptedIds.has(liveIdAt(LIVE_COUNT)) && liveCreated >= LIVE_COUNT
    );

    assert.deepEqual(
      [...acceptedIds].sort(),
      [
        SETTLED_ID,
        ...Array.from({ length: LIVE_COUNT + 1 }, (_unused, index) =>
          liveIdAt(index)
        ),
      ].sort(),
      "every live session acked while the pin was stuck, and nothing else did"
    );
    assert.ok(
      !acceptedIds.has(PINNED_ID),
      "the pinned session never acked, so it is still owed"
    );

    const cursorAfter = source.advanceCalls.at(-1)?.state.observedTopUpdatedAt;
    assert.equal(
      cursorAfter,
      PINNED_AT,
      "the cursor advanced to the oldest still-owed stamp — not further, and not stuck below it"
    );
    assert.deepEqual(
      source.advanceCalls.at(-1)?.state.observedIdsAtTopUpdatedAt,
      [],
      "a prefix boundary serializes an EMPTY tied-top set so the resume scan re-selects the boundary stamp"
    );

    const pinnedBoundary = { sourceKey: SOURCE_KEY, value: PINNED_AT };
    assert.deepEqual(service.readCursorBoundary(), pinnedBoundary);
    source.outbox.clear();
    service.refresh();
    await service.whenSessionSyncSettled();
    await pumpOneTurn();
    assert.deepEqual(
      service.readCursorBoundary(),
      pinnedBoundary,
      "a stuck row with no outbox row still names the boundary"
    );

    assert.equal(
      detectCursorStall({
        previous: laneAt(settledCursor ?? null, 0),
        current: laneAt(cursorAfter ?? null, acceptedIds.size),
      }),
      false,
      "the stall detector is quiet across the advance"
    );
    assert.equal(
      detectCursorStall({
        previous: laneAt(settledCursor ?? null, 0),
        current: laneAt(settledCursor ?? null, acceptedIds.size),
      }),
      true,
      "the same detector still fires on the frozen cursor this change removes"
    );
  } finally {
    service.stop();
  }

  source.outbox.clear();
  source.loadSyncedSessionIds = [];
  const resumed = buildService();
  try {
    resumed.start();
    await drive(
      resumed,
      "the resumed lane re-selected the pinned session",
      () => source.loadSyncedSessionIds.some((ids) => ids.includes(PINNED_ID))
    );
    assert.equal(
      source.pendingOutboxIds(SOURCE_KEY).length > 0,
      true,
      "the resumed lane re-enqueued work of its own, proving it did not simply idle"
    );
    assert.ok(
      source.loadSyncedSessionIds.some((ids) => ids.includes(PINNED_ID)),
      "the un-acked session was re-selected after the restart, with no outbox row to find it by"
    );
  } finally {
    resumed.stop();
  }
});

test("ISS-8041: a boundary that excludes the still-owed id by tied-top set loses it", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession(PINNED_ID, PINNED_AT),
    makeSyncedSession(liveIdAt(1), liveStampAt(1)),
  ]);
  source.advanceSyncState(SOURCE_KEY, {
    observedTopUpdatedAt: PINNED_AT,
    observedIdsAtTopUpdatedAt: [PINNED_ID],
    deadLetteredIds: [],
  });
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: () => Promise.resolve({ accepted: true as const }),
  });
  try {
    service.start();
    await drive(service, "the lane selected the row above the boundary", () =>
      source.loadSyncedSessionIds.some((ids) => ids.includes(liveIdAt(1)))
    );
    assert.ok(
      source.loadSyncedSessionIds.some((ids) => ids.includes(liveIdAt(1))),
      "the lane really ran and selected the row ABOVE the boundary"
    );
    assert.ok(
      !source.loadSyncedSessionIds.some((ids) => ids.includes(PINNED_ID)),
      "the row AT the boundary was excluded — which is why a prefix boundary must serialize an empty set"
    );
  } finally {
    service.stop();
  }
});
