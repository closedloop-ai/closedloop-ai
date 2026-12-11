import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { test } from "vitest";
import { clearOutboxOnAck } from "../src/main/agent-sync/agent-session-outbox-writers.js";
import { processAcceptedAck } from "../src/main/agent-sync/agent-session-sync-accepted-ack.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import type { OutboxClearResult } from "../src/main/agent-sync/outbox-clear-result.js";
import {
  OutboxClearCountKind,
  readClearedRowCount,
} from "../src/main/agent-sync/outbox-clear-result.js";
import { createDbHostAgentDatabase } from "../src/main/database/db-host/db-host-agent-database.js";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  callDbHostOp,
  type DbHostInvokeDeps,
  dispatchDbHostInvoke,
} from "../src/main/database/db-host/db-host-invoke-dispatch.js";
import { createDbHostOpLanes } from "../src/main/database/db-host/db-host-op-lanes.js";
import {
  type DbHostRequest,
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { WriteDispatchState } from "../src/main/database/write-queue.js";
import type { DbHostChildListenerArgs } from "./db-host-fake-child-support.js";
import { FakeSyncSource } from "./fake-sync-source.js";

const SOURCE_KEY = "agent_sessions:target-iss-7957";

async function withDb(
  body: (
    db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>
  ) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss7957-outbox-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-08-24T00:00:00.000Z",
    });
    try {
      await body(db);
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

class VersionSkewedClearSource extends FakeSyncSource {
  override async clearOutboxEntries(
    sourceKey: string,
    ids: string[]
  ): Promise<OutboxClearResult | undefined> {
    await super.clearOutboxEntries(sourceKey, ids);
    return undefined;
  }
}

test("ISS-7957: the store reports rows removed, not ids asked about", async () => {
  await withDb(async (db) => {
    const src = db.syncSource;
    await src.enqueueOutboxEntries?.(SOURCE_KEY, [
      { externalSessionId: "present-1", syncClass: "backfill" },
      { externalSessionId: "present-2", syncClass: "backfill" },
    ]);

    const partial = await src.clearOutboxEntries?.(SOURCE_KEY, [
      "present-1",
      "present-2",
      "never-enqueued",
    ]);
    assert.equal(
      countOf(partial),
      2,
      "a clear over three ids that removed two rows must report 2, not 3"
    );

    const none = await src.clearOutboxEntries?.(SOURCE_KEY, [
      "present-1",
      "present-2",
    ]);
    assert.equal(
      countOf(none),
      0,
      "a re-ack of already-cleared ids must report 0, not the ack length"
    );
  });
});

test("ISS-7957: the store reports the full count when every acked id has a row", async () => {
  await withDb(async (db) => {
    const src = db.syncSource;
    await src.enqueueOutboxEntries?.(SOURCE_KEY, [
      { externalSessionId: "a", syncClass: "backfill" },
      { externalSessionId: "b", syncClass: "incremental" },
      { externalSessionId: "c", syncClass: "backfill" },
    ]);

    const cleared = await src.clearOutboxEntries?.(SOURCE_KEY, ["a", "b", "c"]);
    assert.equal(countOf(cleared), 3, "three rows removed must report 3");
    assert.deepEqual(
      [...((await src.loadPendingOutboxIds?.(SOURCE_KEY)) ?? [])],
      [],
      "and the rows really are gone"
    );
  });
});

test("ISS-7957: the boundary reads a well-formed count, including a structured-clone round trip", () => {
  assert.equal(
    countOf({ deletedRowCount: 2 }),
    2,
    "a well-formed reply yields its count"
  );
  assert.equal(
    countOf(structuredClone({ deletedRowCount: 7 })),
    7,
    "and survives the clone the IPC hop actually performs"
  );
  assert.equal(
    countOf({ deletedRowCount: 0 }),
    0,
    "a reported zero is a MEASURED zero and must arrive as 0, never as unmeasured"
  );
  assert.equal(
    countOf({ deletedRowCount: Number.MAX_SAFE_INTEGER }),
    Number.MAX_SAFE_INTEGER,
    "the largest exactly-representable count is still a believable one"
  );
});

async function clearThroughDbHost(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  ids: string[]
): Promise<unknown> {
  let toMain: ((message: unknown) => void) | undefined;
  const deps: DbHostInvokeDeps = {
    lanes: createDbHostOpLanes(),
    isOpen: () => true,
    probeUndispatchedWrite: () => ({
      state: WriteDispatchState.Absent,
      taskSeq: null,
    }),
    runOnStore: (op: string, args: unknown[]) => callDbHostOp(db, op, args),
    getInsights: (_args, compute) => compute(() => undefined),
    deliver: () => undefined,
  };
  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "message") {
        toMain = args[1];
      }
      return child;
    },
    postMessage(message: DbHostRequest) {
      if (message.kind === DbHostRequestKind.Init) {
        toMain?.({ kind: DbHostResponseKind.Ready, id: message.id });
        return;
      }
      if (message.kind !== DbHostRequestKind.Invoke) {
        return;
      }
      const request = structuredClone(message.args);
      dispatchDbHostInvoke(message.op, request, {
        ...deps,
        deliver: (value: unknown) =>
          toMain?.({
            kind: DbHostResponseKind.Result,
            id: message.id,
            ok: true,
            value: structuredClone(value),
          }),
      }).catch((error: unknown) =>
        toMain?.({
          kind: DbHostResponseKind.Result,
          id: message.id,
          ok: false,
          error: { message: String(error) },
        })
      );
    },
    kill() {},
  };
  const client = new DbHostClient({
    onEmit: () => undefined,
    onLog: () => undefined,
    fork: () => child,
  });
  await client.start({ dataDir: "/tmp/agent-dashboard" });
  try {
    const agentDatabase = createDbHostAgentDatabase(client);
    return await agentDatabase.syncSource.clearOutboxEntries?.(SOURCE_KEY, ids);
  } finally {
    await client.close();
  }
}

test("ISS-7957: the db-host invoke path carries a count of 0 when the delete matched no rows", async () => {
  await withDb(async (db) => {
    await db.syncSource.enqueueOutboxEntries?.(SOURCE_KEY, [
      { externalSessionId: "gone-1", syncClass: "backfill" },
      { externalSessionId: "gone-2", syncClass: "backfill" },
    ]);
    await db.syncSource.clearOutboxEntries?.(SOURCE_KEY, ["gone-1", "gone-2"]);

    const replied = await clearThroughDbHost(db, ["gone-1", "gone-2"]);
    assert.equal(
      countOf(replied),
      0,
      "the count that survived the db-host hop must be the delete's, not the two ids it named"
    );
  });
});

test("ISS-7957: the db-host invoke path carries the rows a delete really removed", async () => {
  await withDb(async (db) => {
    await db.syncSource.enqueueOutboxEntries?.(SOURCE_KEY, [
      { externalSessionId: "live-1", syncClass: "backfill" },
      { externalSessionId: "live-2", syncClass: "incremental" },
      { externalSessionId: "live-3", syncClass: "backfill" },
    ]);

    const replied = await clearThroughDbHost(db, ["live-1", "live-2"]);
    assert.equal(
      countOf(replied),
      2,
      "two rows removed must arrive as 2 across the db-host boundary"
    );
    assert.deepEqual(
      [...((await db.syncSource.loadPendingOutboxIds?.(SOURCE_KEY)) ?? [])],
      ["live-3"],
      "and the delete the child ran is the real one"
    );
  });
});

test("ISS-7957: the boundary keeps the count when a newer peer adds a field it has never heard of", () => {
  assert.equal(
    countOf({ deletedRowCount: 4, deletedByLane: { bulk: 4 } }),
    4,
    "an unknown key must not cost the field this boundary exists to carry"
  );
});

test("ISS-7957: the boundary answers UNMEASURED for a reply it cannot believe", () => {
  for (const reply of [
    undefined,
    null,
    {},
    { deletedRowCount: "2" },
    { deletedRowCount: -1 },
    { deletedRowCount: Number.NaN },
    { deletedRowCount: 1.5 },
    { deletedRowCount: Number.POSITIVE_INFINITY },
    { deletedRowCount: Number.MAX_SAFE_INTEGER + 1 },
    { deletedRowCount: 2 ** 64 },
    [],
    "2",
    2,
  ]) {
    assert.equal(
      countOf(reply),
      undefined,
      `an unbelievable reply must read as unmeasured, not fabricate a count: ${JSON.stringify(reply) ?? String(reply)}`
    );
  }
});

test("ISS-7957: a source with no outbox delegate leaves the count unmeasured", async () => {
  const cleared = await clearOutboxOnAck(
    { sourceKey: SOURCE_KEY, source: null },
    ["s1", "s2"]
  );
  assert.equal(cleared.cleared, true, "ack processing still proceeds");
  assert.ok(
    !Object.hasOwn(cleared, "deletedRowCount"),
    "and the count is OMITTED — a source with no outbox measured nothing"
  );
});

test("ISS-7957: a failed clear reports failure and no count", async () => {
  const source = new FakeSyncSource([]);
  source.clearOutboxEntries = () => {
    throw new Error("write queue closed");
  };
  const cleared = await clearOutboxOnAck({ sourceKey: SOURCE_KEY, source }, [
    "s1",
  ]);
  assert.equal(cleared.cleared, false, "a failed write is not a clear");
  assert.ok(
    !Object.hasOwn(cleared, "deletedRowCount"),
    "and reports no count rather than a zero that would read as measured"
  );
});

test("ISS-7957: the batch event reports 0 when the durable delete matched no rows", async () => {
  const source = new FakeSyncSource([]);
  const events = await driveAck(source, ["s1", "s2"]);
  assert.equal(
    events.at(-1)?.durablyClearedRows,
    0,
    "an ack whose delete removed nothing must report 0, not the two ids it named"
  );
});

test("ISS-7957: the batch event reports the rows a delete really removed", async () => {
  const source = new FakeSyncSource([]);
  source.seedOutbox(SOURCE_KEY, "s1");
  source.seedOutbox(SOURCE_KEY, "s2");
  const events = await driveAck(source, ["s1", "s2"]);
  assert.equal(
    events.at(-1)?.durablyClearedRows,
    2,
    "two rows removed must report 2"
  );
});

test("ISS-7957: the batch event reports the removed subset when only some ids had rows", async () => {
  const source = new FakeSyncSource([]);
  source.seedOutbox(SOURCE_KEY, "s1");
  const events = await driveAck(source, ["s1", "s2"]);
  assert.equal(
    events.at(-1)?.durablyClearedRows,
    1,
    "one row removed out of two acked ids must report 1"
  );
});

test("ISS-7957: the batch event OMITS the count when the clear measured nothing", async () => {
  const events = await driveAck(null, ["s1", "s2"]);
  assert.equal(events.length, 1, "the ack still emits its Success");
  assert.ok(
    !Object.hasOwn(events.at(-1) ?? {}, "durablyClearedRows"),
    "an unmeasured clear must leave the field ABSENT — a `0` here reads as `measured, delivered nothing` and raises the alarm this field exists to help silence"
  );
});

test("ISS-7957: the batch event OMITS the count when a version-skewed peer reports none", async () => {
  const source = new VersionSkewedClearSource([]);
  source.seedOutbox(SOURCE_KEY, "s1");
  const events = await driveAck(source, ["s1"]);
  assert.deepEqual(
    source.pendingOutboxIds(SOURCE_KEY),
    [],
    "sanity: the row really was deleted — the peer did the work and only withheld the count"
  );
  assert.ok(
    !Object.hasOwn(events.at(-1) ?? {}, "durablyClearedRows"),
    "a peer that reports no count must leave the field ABSENT rather than have one fabricated for it"
  );
});

test("ISS-11427: a verified ack also clears the lane's set-aside marker, so the row stops reporting a dead letter", async () => {
  const deps = inertAckDeps();
  deps.rowState.deadLetteredIds.set("delivered", Number.POSITIVE_INFINITY);
  deps.rowState.deadLetteredIds.set(
    "still-set-aside",
    Number.POSITIVE_INFINITY
  );

  await processAcceptedAck(
    {
      ids: ["delivered"],
      syncMode: AgentSessionSyncMode.Incremental,
      sessionCount: 1,
      payloadBytes: 1024,
      latencyMs: 12,
      hasMoreChunks: false,
      remainingChunks: null,
    },
    {
      ...deps,
      clearOutboxDurably: () =>
        Promise.resolve({ cleared: true, deletedRowCount: 1 }),
      emitTelemetry: () => 0,
    }
  );

  assert.deepEqual(
    [...deps.rowState.deadLetteredIds.keys()],
    ["still-set-aside"]
  );
});

async function driveAck(
  source: AgentSessionSyncSource | null,
  ids: string[]
): Promise<Array<{ durablyClearedRows?: number }>> {
  const events: Array<{ durablyClearedRows?: number }> = [];
  await processAcceptedAck(
    {
      ids,
      syncMode: AgentSessionSyncMode.Backfill,
      sessionCount: ids.length,
      payloadBytes: 1024,
      latencyMs: 12,
      hasMoreChunks: false,
      remainingChunks: null,
    },
    {
      ...inertAckDeps(),
      clearOutboxDurably: (ackedIds) =>
        clearOutboxOnAck({ sourceKey: SOURCE_KEY, source }, ackedIds),
      emitTelemetry: (event) => events.push(event),
    }
  );
  return events;
}

function inertAckDeps() {
  return {
    rowState: {
      timeoutCountById: new Map<string, number>(),
      rateLimitedCountById: new Map<string, number>(),
      unknownAckReasonCountById: new Map<string, number>(),
      ingestionFailedCountById: new Map<string, number>(),
      laneStalledSinceMsById: new Map<string, number>(),
      validationFailedCountById: new Map<string, number>(),
      ackOmittedCountById: new Map<string, number>(),
      validationBisectIds: new Set<string>(),
      transportErrorCountById: new Map<string, number>(),
      clearTransportTimeoutBudgetFor: () => {},
      nextRetryAfterMs: new Map<string, number>(),
      deadLetterCountById: new Map<string, number>(),
      chunkValidationCycleById: new Map<string, number>(),
      ackOmittedCycleById: new Map<string, number>(),
      deadLetteredIds: new Map<string, number>(),
    },
    sourceStateGeneration: () => 0,
    isStarted: () => true,
    isCurrentSourceIdentity: () => true,
    dequeue: () => {},
    clearLaneGiveUp: () => {},
    persistCursorIfCaughtUp: () => {},
    applyBoundedFold: () => {},
    deadLetteredCount: () => 0,
    resetDeadLetterRevisitAfterDrainedAck: () => {},
    queueSizes: () => ({ incremental: 0, backfill: 0 }),
    discardPendingChunkTail: () => {},
    schedulePendingPartDrain: () => {},
    scheduleImmediateDrainIfReadyWorkRemains: () => {},
    logInfo: () => {},
    logError: () => {},
  };
}

function countOf(reply: unknown): number | undefined {
  const reading = readClearedRowCount(reply);
  return reading.kind === OutboxClearCountKind.Measured
    ? reading.deletedRowCount
    : undefined;
}
