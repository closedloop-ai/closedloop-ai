import assert from "node:assert/strict";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncProgress } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "rebuild-starvation-target";

const TRANSIENT_TRANSPORT_FAILURE = "socket hang up";

const MAX_SETTLE_TURNS = 500;

async function pumpOneTurn(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

async function waitForSyncSettled(
  service: AgentSessionSyncService,
  predicate: (progress: AgentSessionSyncProgress) => boolean,
  label: string
): Promise<void> {
  for (let turn = 0; turn < MAX_SETTLE_TURNS; turn += 1) {
    if (predicate(service.getSyncProgress())) {
      return;
    }
    await pumpOneTurn();
  }
  throw new Error(
    `sync never settled after ${MAX_SETTLE_TURNS} turns waiting for: ${label} ` +
      `(last progress: ${JSON.stringify(service.getSyncProgress())})`
  );
}

function backfillSeeded(count: number) {
  return (progress: AgentSessionSyncProgress): boolean =>
    progress.pendingBackfillSessions === count;
}

function caughtUp(progress: AgentSessionSyncProgress): boolean {
  return (
    progress.caughtUp &&
    progress.pendingBackfillSessions === 0 &&
    progress.pendingIncrementalSessions === 0
  );
}

function makeRebuildCorpus(count: number): {
  source: FakeSyncSource;
  ids: string[];
} {
  const sessions: SyncedAgentSession[] = [];
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = `session-${String(i).padStart(3, "0")}`;
    ids.push(id);
    const minute = String(i % 60).padStart(2, "0");
    sessions.push(makeSyncedSession(id, `2026-06-08T12:${minute}:00.000Z`));
  }
  return { source: new FakeSyncSource(sessions), ids };
}

test("ISS-4712: a rebuild bumping updated_at on backfill-queued sessions does NOT repopulate the incremental lane or starve the backfill drain", async () => {
  const CORPUS = 6;
  const { source, ids } = makeRebuildCorpus(CORPUS);
  let blockSends = true;
  const acceptedIds = new Set<string>();
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: (batch) => {
      if (blockSends) {
        return Promise.reject(new Error(TRANSIENT_TRANSPORT_FAILURE));
      }
      for (const session of batch.sessions) {
        acceptedIds.add(session.externalSessionId);
      }
      return Promise.resolve({ accepted: true });
    },
  });

  const settleTick = async (): Promise<void> => {
    await service.whenSessionSyncSettled();
    await pumpOneTurn();
  };

  try {
    service.start();
    await waitForSyncSettled(
      service,
      backfillSeeded(CORPUS),
      "corpus seeded into backfill"
    );
    await settleTick();
    assert.equal(
      service.getSyncProgress().pendingIncrementalSessions,
      0,
      "nothing is on the incremental lane after the initial full-corpus seed"
    );

    for (let i = 0; i < CORPUS; i += 1) {
      const minute = String(i % 60).padStart(2, "0");
      source.upsert(
        makeSyncedSession(ids[i], `2026-06-08T13:${minute}:00.000Z`)
      );
    }

    for (let tick = 0; tick < 3; tick += 1) {
      service.refresh();
      await settleTick();
      assert.equal(
        service.getSyncProgress().pendingIncrementalSessions,
        0,
        `rebuild churn did not repopulate the incremental lane (tick ${tick})`
      );
      assert.equal(
        service.getSyncProgress().pendingBackfillSessions,
        CORPUS,
        `backfill still owns the full corpus after rebuild tick ${tick}`
      );
    }

    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      0,
      "the transient transport failures did not dead-letter any session"
    );

    blockSends = false;
    service.refresh();
    await waitForSyncSettled(
      service,
      caughtUp,
      "backfill drains the whole corpus after the rebuild"
    );

    assert.equal(
      acceptedIds.size,
      CORPUS,
      "every rebuild-churned session ultimately synced via the backfill lane"
    );
  } finally {
    service.stop();
  }
});
