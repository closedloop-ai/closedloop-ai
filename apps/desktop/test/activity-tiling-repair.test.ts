import { describe, expect, it } from "vitest";
import {
  createOutboxWriters,
  type OutboxWriteTarget,
} from "../src/main/agent-sync/agent-session-outbox-writers.js";
import {
  type AcceptedAckDeps,
  type AcceptedAckInput,
  processAcceptedAck,
} from "../src/main/agent-sync/agent-session-sync-accepted-ack.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  recordActivityTilingDebt,
  requeueOwedActivityTilings,
  settleActivityTilingDebt,
} from "../src/main/database/activity-tiling-repair-store.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import {
  makeSessionWithLargeTiling,
  settleSelfContinuedDrain,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";
import type { OpenTestPrisma } from "./prisma-test-utils.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const COMPUTE_TARGET_ID = "compute-target-iss7265-repair";

const SEEDED_UPDATED_AT = "2026-06-01T00:00:00.000Z";
const FUTURE_UPDATED_AT = "2099-01-01T00:00:00.000Z";
const RECORDED_AT = "2026-06-02T00:00:00.000Z";

const STRIPPED_SESSION = "s-stripped";
const INTACT_SESSION = "s-intact";

type Store = OpenTestPrisma["db"];

async function seedSession(
  store: Store,
  id: string,
  updatedAt: string = SEEDED_UPDATED_AT
): Promise<void> {
  await store.query(
    "INSERT INTO sessions (id, status, updated_at, last_activity_at) VALUES ($1, 'inactive', $2, $2)",
    [id, updatedAt]
  );
}

async function updatedAt(store: Store, id: string): Promise<string | null> {
  const result = await store.query<{ updated_at: string | null }>(
    "SELECT updated_at FROM sessions WHERE id = $1",
    [id]
  );
  return result.rows[0]?.updated_at ?? null;
}

async function debtRows(
  store: Store
): Promise<{ sessionId: string; requeuedAt: string | null }[]> {
  const result = await store.query<{
    session_id: string;
    requeued_at: string | null;
  }>(
    "SELECT session_id, requeued_at FROM activity_tiling_repair_owed ORDER BY session_id",
    []
  );
  return result.rows.map((row) => ({
    sessionId: row.session_id,
    requeuedAt: row.requeued_at ?? null,
  }));
}

function prismaWithMutationBeforeFirstWrite(
  prisma: DesktopPrisma,
  mutate: () => Promise<void>
): DesktopPrisma {
  let pending = true;
  return {
    ...prisma,
    write: async <T>(fn: (client: never) => Promise<T>): Promise<T> => {
      if (pending) {
        pending = false;
        await mutate();
      }
      return await prisma.write(fn as never);
    },
  } as DesktopPrisma;
}

describe("the durable tiling-debt ledger", () => {
  it("re-queues an owed tiling by bumping the column the sync cursor selects on", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await seedSession(store, STRIPPED_SESSION);
      await seedSession(store, INTACT_SESSION);
      await recordActivityTilingDebt(prisma, [STRIPPED_SESSION], RECORDED_AT);

      const result = await requeueOwedActivityTilings(prisma, () => undefined);

      expect(result.requeued).toBe(1);
      const bumped = await updatedAt(store, STRIPPED_SESSION);
      expect(bumped).not.toBe(SEEDED_UPDATED_AT);
      expect(bumped === null ? "" : bumped > SEEDED_UPDATED_AT).toBe(true);
      expect(await updatedAt(store, INTACT_SESSION)).toBe(SEEDED_UPDATED_AT);
    } finally {
      await close();
    }
  });

  it("CONVERGES — the second pass re-queues nothing, and `requeued_at` is why", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await seedSession(store, STRIPPED_SESSION);
      await recordActivityTilingDebt(prisma, [STRIPPED_SESSION], RECORDED_AT);

      expect(
        (await requeueOwedActivityTilings(prisma, () => undefined)).requeued
      ).toBe(1);
      const afterFirst = await updatedAt(store, STRIPPED_SESSION);

      const second = await requeueOwedActivityTilings(prisma, () => undefined);
      expect(second.requeued).toBe(0);
      expect(await updatedAt(store, STRIPPED_SESSION)).toBe(afterFirst);

      await store.query(
        "UPDATE activity_tiling_repair_owed SET requeued_at = NULL WHERE session_id = $1",
        [STRIPPED_SESSION]
      );
      expect(
        (await requeueOwedActivityTilings(prisma, () => undefined)).requeued
      ).toBe(1);
    } finally {
      await close();
    }
  });

  it("does NOT re-open an already-asked debt when the same session strips again", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await seedSession(store, STRIPPED_SESSION);
      await recordActivityTilingDebt(prisma, [STRIPPED_SESSION], RECORDED_AT);
      await requeueOwedActivityTilings(prisma, () => undefined);
      const asked = (await debtRows(store))[0]?.requeuedAt;
      expect(asked).not.toBeNull();

      await recordActivityTilingDebt(
        prisma,
        [STRIPPED_SESSION],
        "2026-06-09T00:00:00.000Z"
      );

      expect(await debtRows(store)).toEqual([
        { sessionId: STRIPPED_SESSION, requeuedAt: asked },
      ]);
      expect(
        (await requeueOwedActivityTilings(prisma, () => undefined)).requeued
      ).toBe(0);
    } finally {
      await close();
    }
  });

  it("settles a debt so a LATER strip of the same session is asked for again", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await seedSession(store, STRIPPED_SESSION);
      await recordActivityTilingDebt(prisma, [STRIPPED_SESSION], RECORDED_AT);
      await requeueOwedActivityTilings(prisma, () => undefined);

      await settleActivityTilingDebt(prisma, [STRIPPED_SESSION]);
      expect(await debtRows(store)).toEqual([]);

      await recordActivityTilingDebt(
        prisma,
        [STRIPPED_SESSION],
        "2026-06-10T00:00:00.000Z"
      );
      expect(await debtRows(store)).toEqual([
        { sessionId: STRIPPED_SESSION, requeuedAt: null },
      ]);
      expect(
        (await requeueOwedActivityTilings(prisma, () => undefined)).requeued
      ).toBe(1);
    } finally {
      await close();
    }
  });

  it("never drags a session BACKWARD past a live writer, and still stops asking", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await seedSession(store, STRIPPED_SESSION);
      await recordActivityTilingDebt(prisma, [STRIPPED_SESSION], RECORDED_AT);

      const result = await requeueOwedActivityTilings(
        prismaWithMutationBeforeFirstWrite(prisma, async () => {
          await store.query(
            "UPDATE sessions SET updated_at = $1 WHERE id = $2",
            [FUTURE_UPDATED_AT, STRIPPED_SESSION]
          );
        }),
        () => undefined
      );

      expect(result.requeued).toBe(0);
      expect(await updatedAt(store, STRIPPED_SESSION)).toBe(FUTURE_UPDATED_AT);
      expect(await debtRows(store)).toEqual([
        { sessionId: STRIPPED_SESSION, requeuedAt: expect.any(String) },
      ]);
      expect(
        (await requeueOwedActivityTilings(prisma, () => undefined)).requeued
      ).toBe(0);
    } finally {
      await close();
    }
  });
});

describe("processAcceptedAck tiling-debt bookkeeping", () => {
  it("records the confirmed stripped sessions as owed and settles the intact ones", async () => {
    const debt = await driveAckDebt({
      ids: [STRIPPED_SESSION, INTACT_SESSION],
      acceptedSessionIds: [STRIPPED_SESSION, INTACT_SESSION],
      tilingStrippedSessionIds: [STRIPPED_SESSION],
    });

    expect(debt).toEqual([
      { owed: [STRIPPED_SESSION], settled: [INTACT_SESSION] },
    ]);
  });

  it("does not owe a tiling for a row the server did NOT confirm", async () => {
    const debt = await driveAckDebt({
      ids: [STRIPPED_SESSION, INTACT_SESSION],
      acceptedSessionIds: [INTACT_SESSION],
      tilingStrippedSessionIds: [STRIPPED_SESSION],
    });

    expect(debt).toEqual([{ owed: [], settled: [INTACT_SESSION] }]);
  });

  it("writes nothing at all when the caller measured no strip state", async () => {
    const debt = await driveAckDebt({
      ids: [STRIPPED_SESSION],
      acceptedSessionIds: [STRIPPED_SESSION],
      tilingStrippedSessionIds: undefined,
    });

    expect(debt).toEqual([]);
  });

  it("commits the debt BEFORE the durable outbox clear, and records it even when that clear fails", async () => {
    const order: string[] = [];
    const debt: { owed: string[]; settled: string[] }[] = [];
    await processAcceptedAck(
      {
        syncMode: "incremental",
        ids: [STRIPPED_SESSION],
        sessionCount: 1,
        payloadBytes: 4096,
        latencyMs: 120,
        hasMoreChunks: false,
        remainingChunks: null,
        acceptedSessionIds: [STRIPPED_SESSION],
        tilingStrippedSessionIds: [STRIPPED_SESSION],
      },
      {
        ...inertAckDeps(),
        clearOutboxDurably: () => {
          order.push("clear");
          return Promise.resolve({ cleared: false });
        },
        recordTilingDebt: (write) => {
          debt.push(write);
          return Promise.resolve().then(() => {
            order.push("debt");
          });
        },
      }
    );

    expect(debt).toEqual([{ owed: [STRIPPED_SESSION], settled: [] }]);
    expect(order).toEqual(["debt", "clear"]);
  });

  it("waits for the FINAL chunk, because a non-final chunk has dequeued nothing", async () => {
    const nonFinal = await driveAckDebt({
      ids: [STRIPPED_SESSION],
      acceptedSessionIds: [STRIPPED_SESSION],
      tilingStrippedSessionIds: [STRIPPED_SESSION],
      hasMoreChunks: true,
      remainingChunks: 2,
    });
    expect(nonFinal).toEqual([]);

    const final = await driveAckDebt({
      ids: [STRIPPED_SESSION],
      acceptedSessionIds: [STRIPPED_SESSION],
      tilingStrippedSessionIds: [STRIPPED_SESSION],
      hasMoreChunks: false,
    });
    expect(final).toEqual([{ owed: [STRIPPED_SESSION], settled: [] }]);
  });
});

describe("the repair's capability gate", () => {
  it("stays silent until the server can merge a multi-part tiling", () => {
    const { writers, spy } = writersWithRepairSpy();

    writers.repairOwedTilings(false);

    expect(spy.calls).toBe(0);
  });

  it("drains the ledger once, not once per tick", () => {
    const { writers, spy } = writersWithRepairSpy();

    writers.repairOwedTilings(true);
    writers.repairOwedTilings(true);
    writers.repairOwedTilings(true);

    expect(spy.calls).toBe(1);
  });

  it("re-arms when the capability goes away, so a later debt is still swept", () => {
    const { writers, spy } = writersWithRepairSpy();

    writers.repairOwedTilings(true);
    expect(spy.calls).toBe(1);
    writers.repairOwedTilings(false);
    writers.repairOwedTilings(false);
    expect(spy.calls).toBe(1);

    writers.repairOwedTilings(true);
    writers.repairOwedTilings(true);

    expect(spy.calls).toBe(2);
  });
});

describe("agent-session sync lane tiling-repair wiring", () => {
  it("records the debt for a session the LANE actually delivered stripped", async () => {
    const source = new FakeSyncSource([
      makeSessionWithLargeTiling(STRIPPED_SESSION),
    ]);

    await runLane(source);

    expect(source.tilingDebtOwed).toEqual([STRIPPED_SESSION]);
    expect(source.tilingDebtSettled).toEqual([]);
  });

  it("settles instead for a session the lane delivered with everything it had", async () => {
    const source = new FakeSyncSource([
      makeSyncedSession(INTACT_SESSION, "2026-06-08T12:00:00.000Z"),
    ]);

    await runLane(source);

    expect(source.tilingDebtOwed).toEqual([]);
    expect(source.tilingDebtSettled).toEqual([INTACT_SESSION]);
  });

  it("sweeps the ledger only once the server advertises activity chunking", async () => {
    const withoutCapability = new FakeSyncSource([
      makeSyncedSession(INTACT_SESSION, "2026-06-08T12:00:00.000Z"),
    ]);
    await runLane(withoutCapability);
    expect(withoutCapability.tilingRepairSweeps).toBe(0);

    const withCapability = new FakeSyncSource([
      makeSyncedSession(INTACT_SESSION, "2026-06-08T12:00:00.000Z"),
    ]);
    await runLane(withCapability, { activityChunking: true });
    expect(withCapability.tilingRepairSweeps).toBe(1);
  });
});

async function runLane(
  source: FakeSyncSource,
  capabilities: { activityChunking?: boolean } = {}
): Promise<void> {
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET_ID,
    isSyncActivityChunkingSupported: () =>
      capabilities.activityChunking === true,
    sendBatch: () => Promise.resolve({ accepted: true as const }),
  });
  service.start();
  try {
    await settleSelfContinuedDrain(service);
  } finally {
    service.stop();
  }
}

async function driveAckDebt(
  overrides: Partial<AcceptedAckInput>
): Promise<{ owed: string[]; settled: string[] }[]> {
  const debt: { owed: string[]; settled: string[] }[] = [];
  const ids = overrides.ids ?? [STRIPPED_SESSION];
  await processAcceptedAck(
    {
      syncMode: "incremental",
      sessionCount: ids.length,
      payloadBytes: 4096,
      latencyMs: 120,
      hasMoreChunks: false,
      remainingChunks: null,
      acceptedSessionIds: ids,
      ...overrides,
      ids,
    },
    {
      ...inertAckDeps(),
      recordTilingDebt: (write) => {
        debt.push(write);
        return Promise.resolve();
      },
    }
  );
  return debt;
}

function writersWithRepairSpy(): {
  writers: ReturnType<typeof createOutboxWriters>;
  spy: { calls: number };
} {
  const spy = { calls: 0 };
  const source = {
    requeueOwedActivityTilings: () => {
      spy.calls += 1;
      return 0;
    },
  } as unknown as AgentSessionSyncSource;
  const target: OutboxWriteTarget = { sourceKey: "lane:target", source };
  return { writers: createOutboxWriters(() => target), spy };
}

function inertAckDeps(): AcceptedAckDeps {
  return {
    rowState: {
      timeoutCountById: new Map(),
      rateLimitedCountById: new Map(),
      unknownAckReasonCountById: new Map(),
      ingestionFailedCountById: new Map(),
      laneStalledSinceMsById: new Map(),
      validationFailedCountById: new Map(),
      ackOmittedCountById: new Map(),
      validationBisectIds: new Set(),
      transportErrorCountById: new Map(),
      clearTransportTimeoutBudgetFor: () => undefined,
      nextRetryAfterMs: new Map(),
      deadLetterCountById: new Map(),
      chunkValidationCycleById: new Map(),
      ackOmittedCycleById: new Map(),
      deadLetteredIds: new Map(),
    },
    clearOutboxDurably: (ids) =>
      Promise.resolve({ cleared: true, deletedRowCount: ids.length }),
    sourceStateGeneration: () => 0,
    isStarted: () => true,
    isCurrentSourceIdentity: () => true,
    dequeue: () => undefined,
    clearLaneGiveUp: () => undefined,
    persistCursorIfCaughtUp: () => undefined,
    applyBoundedFold: () => undefined,
    deadLetteredCount: () => 0,
    resetDeadLetterRevisitAfterDrainedAck: () => undefined,
    queueSizes: () => ({ incremental: 0, backfill: 0 }),
    discardPendingChunkTail: () => undefined,
    schedulePendingPartDrain: () => undefined,
    scheduleImmediateDrainIfReadyWorkRemains: () => undefined,
    emitTelemetry: () => undefined,
    logInfo: () => undefined,
    logError: () => undefined,
  };
}
