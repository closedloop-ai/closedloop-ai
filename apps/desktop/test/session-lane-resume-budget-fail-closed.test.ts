import assert from "node:assert/strict";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { afterEach, beforeEach, test } from "vitest";
import type { AgentSessionSyncBatch } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import {
  buildAgentSessionSyncSourceKey,
  type SessionOutboxEngineState,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  DB_HOST_REPLY_REJECTED_CATEGORY,
  resetDbHostReplyRejectionThrottle,
} from "../src/main/telemetry/db-host-reply-rejection.js";
import { DbHostRejectedReplyOp } from "../src/main/telemetry/telemetry-protocol.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  armTelemetry,
  makeAcceptingService as makeService,
  sentIds,
  settle,
} from "./agent-session-sync-service-fixture.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "resume-budget-target";
const SOURCE_KEY = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);
const DEFERRED_ID = "deferred-1";
const FRESH_ID = "fresh-after-cursor";
const TOP_UPDATED_AT = "2026-07-20T00:00:00.000Z";
const AFTER_TOP_UPDATED_AT = "2026-07-21T00:00:00.000Z";
const FAR_FUTURE = "2099-01-01T00:00:00.000Z";

beforeEach(() => {
  resetDbHostReplyRejectionThrottle();
});

let restoreTelemetry: (() => void) | null = null;
afterEach(() => {
  restoreTelemetry?.();
  restoreTelemetry = null;
});

function captureTelemetry(): ReturnType<typeof armTelemetry>["events"] {
  const armed = armTelemetry();
  restoreTelemetry = armed.restore;
  return armed.events;
}

function rejectedOps(
  events: ReturnType<typeof captureTelemetry>
): (string | undefined)[] {
  return events
    .filter((event) => event.category === DB_HOST_REPLY_REJECTED_CATEGORY)
    .map((event) => event.diagnostics?.dbHostReplyRejected?.op);
}

function makeAcceptingService(
  source: FakeSyncSource,
  sent: AgentSessionSyncBatch[]
): AgentSessionSyncService {
  return makeService(source, sent, COMPUTE_TARGET);
}

type RetryReadScript = (
  readIndex: number,
  real: () => SessionOutboxEngineState[] | Promise<SessionOutboxEngineState[]>
) => unknown;

class ScriptedRetryStateSource extends FakeSyncSource {
  reads = 0;
  script: RetryReadScript = (_readIndex, real) => real();

  override loadPendingSessionOutboxEngineState(
    sourceKey: string
  ): SessionOutboxEngineState[] | Promise<SessionOutboxEngineState[]> {
    this.reads += 1;
    return this.script(this.reads, () =>
      super.loadPendingSessionOutboxEngineState(sourceKey)
    ) as SessionOutboxEngineState[];
  }
}

test("ISS-8617: fake retry-state selector treats explicit null stall state as zero-state", async () => {
  const source = new FakeSyncSource([]);
  await source.enqueueOutboxEntries(SOURCE_KEY, [
    {
      externalSessionId: "zero-state",
      syncClass: AgentSessionSyncMode.Backfill,
    },
  ]);

  const row = [...source.outbox.values()].find(
    (entry) => entry.id === "zero-state"
  );
  assert.equal(row?.status, OutboxStatus.Pending);
  assert.ok(row, "queued row exists in the fake source");
  row.laneStalledSince = null;

  assert.deepEqual(
    await source.loadPendingSessionOutboxEngineState(SOURCE_KEY),
    [],
    "explicit null matches SQLite's lane_stalled_since IS NOT NULL selector"
  );

  row.laneStalledSince = "2026-07-20T00:00:00.000Z";
  assert.deepEqual(
    await source.loadPendingSessionOutboxEngineState(SOURCE_KEY),
    [
      {
        id: "zero-state",
        attemptCount: 0,
        permanentAttemptCount: 0,
        deadLetterRecoveryCount: 0,
        nextAttemptAt: null,
        lastError: null,
        laneStalledSince: "2026-07-20T00:00:00.000Z",
      },
    ]
  );
});

async function seedDeferredRow(source: FakeSyncSource): Promise<void> {
  source.advanceSyncState(SOURCE_KEY, {
    observedTopUpdatedAt: TOP_UPDATED_AT,
    observedIdsAtTopUpdatedAt: [DEFERRED_ID],
    deadLetteredIds: [],
  });
  await source.enqueueOutboxEntries(SOURCE_KEY, [
    { externalSessionId: DEFERRED_ID, syncClass: "backfill" },
  ]);
  source.recordOutboxRetry(
    SOURCE_KEY,
    DEFERRED_ID,
    4,
    FAR_FUTURE,
    "ingestion_failed",
    null
  );
}

async function seededSource(): Promise<ScriptedRetryStateSource> {
  const source = new ScriptedRetryStateSource([
    makeSyncedSession(DEFERRED_ID, TOP_UPDATED_AT),
    makeSyncedSession(FRESH_ID, AFTER_TOP_UPDATED_AT),
  ]);
  await seedDeferredRow(source);
  return source;
}

async function scriptedSource(
  onRead: number,
  reply: unknown
): Promise<ScriptedRetryStateSource> {
  const source = await seededSource();
  source.script = (readIndex, real) => (readIndex === onRead ? reply : real());
  return source;
}

test("fail closed: a THROWING budget read sends nothing, seeds no budget, and leaves the identity un-hydrated", async () => {
  const source = await seededSource();
  source.script = (readIndex) => {
    if (readIndex === 1) {
      throw new Error("sync_state table is locked");
    }
    return [];
  };
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeAcceptingService(source, sent);

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.equal(source.reads, 1, "the budget read ran");
  assert.deepEqual(
    sentIds(sent),
    [],
    "nothing is sent on a tick whose budget read failed"
  );
  service.stop();
});

test("fail closed: an UNREADABLE budget reply sends nothing, for every unreadable shape", async () => {
  const unreadable: readonly unknown[] = [
    { rows: [] },
    [{ id: 7, attemptCount: "4", nextAttemptAt: 0 }],
  ];
  for (const reply of unreadable) {
    const source = await scriptedSource(1, reply);
    const sent: AgentSessionSyncBatch[] = [];
    const service = makeAcceptingService(source, sent);

    service.start({ historicalBackfill: false });
    await settle(service);

    assert.equal(source.reads, 1, "the budget read ran");
    assert.deepEqual(
      sentIds(sent),
      [],
      `expected ${JSON.stringify(reply)} to abandon the pass, not read as an empty outbox`
    );
    service.stop();
  }
});

test("fail closed: the next tick RECOVERS — the pass runs and sends, and the deferred row stays deferred by its persisted deadline", async () => {
  const source = await scriptedSource(1, { rows: [] });
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeAcceptingService(source, sent);

  service.start({ historicalBackfill: false });
  await settle(service);
  assert.deepEqual(sentIds(sent), [], "the failed tick sent nothing");

  service.refresh();
  await settle(service);
  service.refresh();
  await settle(service);

  assert.ok(
    source.reads >= 2,
    "the identity was re-armed and the budget read retried"
  );
  assert.deepEqual(
    sentIds(sent),
    [FRESH_ID],
    "the recovered pass delivered the session that carries no persisted budget"
  );
  assert.deepEqual(
    source.pendingOutboxIds(SOURCE_KEY),
    [DEFERRED_ID],
    "and the mid-backoff row is deferred by its persisted next_attempt_at, not sent and not lost"
  );
  service.stop();
});

test("fail closed: a THROWING read abandons the pass WITHOUT claiming the peer answered a bad shape", async () => {
  const events = captureTelemetry();
  const source = await seededSource();
  source.script = (readIndex) => {
    if (readIndex === 1) {
      throw new Error("no such column: lane_stalled_since");
    }
    return [];
  };
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeAcceptingService(source, sent);

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.deepEqual(sentIds(sent), [], "the throwing tick sent nothing");
  assert.deepEqual(
    rejectedOps(events),
    [],
    "a throw is not a refused reply and must not be counted as one"
  );
  service.stop();
});

test("fail closed: a PERSISTENT failure reports once per window, not once per 5s tick", async () => {
  const events = captureTelemetry();
  const source = await seededSource();
  source.script = () => ({ rows: [] });
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeAcceptingService(source, sent);

  service.start({ historicalBackfill: false });
  await settle(service);
  service.refresh();
  await settle(service);
  service.refresh();
  await settle(service);

  assert.ok(source.reads >= 3, "every tick re-attempted the failing read");
  assert.deepEqual(
    rejectedOps(events),
    [DbHostRejectedReplyOp.LoadPendingSessionOutboxEngineState],
    "a wedge that spans many ticks is one monitored event, not one per tick"
  );
  service.stop();
});

test("fail closed: a failed PENDING-IDS read abandons the pass too — the third abort condition", async () => {
  const source = await seededSource();
  let idReads = 0;
  source.loadPendingOutboxIds = (): string[] => {
    idReads += 1;
    if (idReads === 1) {
      throw new Error("database is locked");
    }
    return [DEFERRED_ID];
  };
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeAcceptingService(source, sent);

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.equal(idReads, 1, "the pending-ids read ran");
  assert.deepEqual(
    sentIds(sent),
    [],
    "nothing is sent on a tick whose un-acked prefix was never re-enqueued"
  );
  assert.equal(
    source.reads,
    0,
    "and the budget read never ran — the pass stopped at the failed prefix read"
  );
  service.stop();
});

test("fail closed: a healthy EMPTY outbox still lets the pass proceed and SEND (positive sibling)", async () => {
  const source = new ScriptedRetryStateSource([
    makeSyncedSession("fresh-1", TOP_UPDATED_AT),
  ]);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeAcceptingService(source, sent);

  service.start();
  await settle(service);

  assert.deepEqual(
    sentIds(sent),
    ["fresh-1"],
    "an empty budget completes the resume and the lane sends"
  );
  service.stop();
});
