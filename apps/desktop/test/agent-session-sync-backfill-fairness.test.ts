import assert from "node:assert/strict";
import { test } from "vitest";
import { BACKFILL_SESSION_BATCH_SIZE } from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "backfill-fairness-target";

const CORPUS = BACKFILL_SESSION_BATCH_SIZE * 3;

const MAX_SELECTION_TICKS = 80;

const CORPUS_DAY = "2026-06-08";
const LIVE_DAY = "2026-06-09";

const LIVE_ID_PREFIX = "live-";

async function pumpOneTurn(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

function timestampAt(day: string, index: number): string {
  const hour = String(Math.floor(index / 60) % 24).padStart(2, "0");
  const minute = String(index % 60).padStart(2, "0");
  return `${day}T${hour}:${minute}:00.000Z`;
}

function makeBackfillCorpus(): { source: FakeSyncSource; ids: string[] } {
  const sessions: SyncedAgentSession[] = [];
  const ids: string[] = [];
  for (let i = 0; i < CORPUS; i += 1) {
    const id = `corpus-${String(i).padStart(3, "0")}`;
    ids.push(id);
    sessions.push(makeSyncedSession(id, timestampAt(CORPUS_DAY, i)));
  }
  return { source: new FakeSyncSource(sessions), ids };
}

test("ISS-6166: a continuously-replenished incremental lane does not starve the historical backfill", async () => {
  const { source, ids } = makeBackfillCorpus();
  const acceptedIds = new Set<string>();
  let liveSessionsCreated = 0;
  let liveChurnEnabled = true;
  let incrementalWins = 0;
  let backfillWins = 0;
  const laneOrder: string[] = [];

  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: (batch) => {
      const wonByIncremental = batch.sessions.some((session) =>
        session.externalSessionId.startsWith(LIVE_ID_PREFIX)
      );
      if (wonByIncremental) {
        incrementalWins += 1;
        laneOrder.push("incremental");
      } else {
        backfillWins += 1;
        laneOrder.push("backfill");
      }
      for (const session of batch.sessions) {
        acceptedIds.add(session.externalSessionId);
      }
      if (liveChurnEnabled) {
        liveSessionsCreated += 1;
        source.upsert(
          makeSyncedSession(
            `${LIVE_ID_PREFIX}${String(liveSessionsCreated).padStart(3, "0")}`,
            timestampAt(LIVE_DAY, liveSessionsCreated)
          )
        );
      }
      return Promise.resolve({ accepted: true });
    },
  });

  try {
    service.start();
    for (let tick = 0; tick < MAX_SELECTION_TICKS; tick += 1) {
      await service.whenSessionSyncSettled();
      await pumpOneTurn();
      if (service.getSyncProgress().pendingBackfillSessions === 0) {
        break;
      }
      service.refresh();
    }

    assert.ok(
      incrementalWins > 0,
      "the incremental lane won ticks while the backfill still owed rows"
    );
    assert.equal(
      service.getSyncProgress().pendingBackfillSessions,
      0,
      `the historical backfill drained despite unbroken incremental pressure (backfill won ${backfillWins} tick(s), incremental ${incrementalWins}, accepted ${acceptedIds.size} session(s))`
    );
    assert.ok(
      backfillWins >= 3,
      `the backfill lane won a tick repeatedly, not once (won ${backfillWins})`
    );
    const adjacentBackfillWins = laneOrder.filter(
      (lane, index) =>
        index > 0 && lane === "backfill" && laneOrder[index - 1] === "backfill"
    ).length;
    assert.equal(
      adjacentBackfillWins,
      0,
      `the backfill reservation was spent each time it fired, never latched on (order: ${laneOrder.join(",")})`
    );
    for (const id of ids) {
      assert.ok(
        acceptedIds.has(id),
        `historical session ${id} reached the cloud`
      );
    }

    liveChurnEnabled = false;
    const sourceKey = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);
    for (let tick = 0; tick < MAX_SELECTION_TICKS; tick += 1) {
      service.refresh();
      await service.whenSessionSyncSettled();
      await pumpOneTurn();
      const progress = service.getSyncProgress();
      if (
        progress.caughtUp &&
        progress.pendingIncrementalSessions === 0 &&
        progress.pendingBackfillSessions === 0
      ) {
        break;
      }
    }

    assert.equal(
      service.getSyncProgress().caughtUp,
      true,
      "the lane reached a caught-up state once the live churn stopped"
    );
    const lastAdvance = source.advanceCalls.at(-1);
    assert.equal(
      lastAdvance?.sourceKey,
      sourceKey,
      "the durable cursor was persisted for this source key"
    );
    assert.equal(
      lastAdvance?.state.observedTopUpdatedAt,
      timestampAt(LIVE_DAY, liveSessionsCreated),
      "the persisted watermark advanced to the newest session the lane acked, not the pre-backlog position"
    );
  } finally {
    service.stop();
  }
});
