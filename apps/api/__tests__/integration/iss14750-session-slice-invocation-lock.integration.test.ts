/**
 * ISS-14750 against a real Postgres: a session slice must not wait on an open
 * component-invocation transaction for the same session.
 *
 * In production the slice's `UPDATE artifacts` (`writeSessionArtifactMetadata`)
 * fires the `artifacts_session_detail_list_columns_update` trigger, which
 * updates the session's `session_detail` row. The invocation lane used to hold
 * that row `FOR UPDATE` from the start of every part ingest to its commit, so
 * the slice waited on `Lock:transactionid` until the invocation transaction
 * ended, past its own 30 s deadline on a large session.
 *
 * The holder here is the real `ingestPart` transaction, kept open after its
 * ingest through the `recordWrite` hook that runs on the same transaction. The
 * part is part 0 of 2, so it stages and never activates: activation's own
 * `session_detail` update still takes the row, from that statement to commit.
 *
 * The second case is a long ingest of a large session: a same-session
 * invocation writer that reaches the advisory lock meanwhile waits on it, with
 * no skip and no lock timeout, and only its own interactive-transaction
 * deadline ends it, rolled back as `ingestion_failed`.
 *
 * The third case is the deploy overlap: a pod still on the build before the
 * advisory key holds the session row `FOR UPDATE`, and the new path waits on it.
 */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  AgentComponentInvocationSyncAckState,
  AgentComponentInvocationSyncRejectReason,
} from "@repo/api/src/types/agent-component-invocation";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildItem,
  buildPart,
} from "@/__tests__/support/agent-sessions/service/component-invocations.test-db";
import {
  buildSessionChunk,
  createComputeTarget,
  ingestChunk,
} from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { INVOCATION_INGEST_TX_OPTIONS } from "@/app/agent-sessions/service/component-invocation-helpers";
import { agentComponentInvocationsService } from "@/app/agent-sessions/service/component-invocations";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const organizations = createCommittedTestOrganizationTracker();
afterEach(async () => {
  vi.useRealTimers();
  await organizations.cleanup();
});

const EXTERNAL_SESSION_ID = "iss-14750-session";

type BlockedBackend = {
  waitEventType: string | null;
  waitEvent: string | null;
  query: string;
};

type SessionContext = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
};

describeIfDb(
  "ISS-14750 session slice vs an open invocation transaction",
  () => {
    it("commits and acks the session slice while the invocation lane's transaction is open", async () => {
      const { context, firstAck } = await createSessionContext();
      expect(firstAck).toEqual([EXTERNAL_SESSION_ID]);
      const items = buildSessionItems();
      const held = deferred<number>();
      const release = deferred<void>();
      const invocation = agentComponentInvocationsService.ingestPart(
        {
          organizationId: context.organizationId,
          computeTargetId: context.computeTargetId,
          part: buildPart({
            externalSessionId: EXTERNAL_SESSION_ID,
            allItems: items,
            items: [items[0]],
            partCount: 2,
          }),
        },
        async (tx) => {
          const [backend] = await tx.$queryRaw<
            { pid: number }[]
          >`SELECT pg_backend_pid() AS pid`;
          held.resolve(backend.pid);
          await release.promise;
        }
      );
      const holderPid = await held.promise;

      const slice = ingestChunk(
        context,
        randomUUID(),
        buildSessionChunk({
          externalSessionId: EXTERNAL_SESSION_ID,
          name: "After",
          eventIds: ["evt-0", "evt-1"],
          dataRevision: 2,
        })
      );
      let outcome: Awaited<ReturnType<typeof settleOrBlock>>;
      try {
        // While the invocation transaction is still open, the slice either
        // commits or parks behind it, and a parked slice shows up as a backend
        // the holder blocks.
        outcome = await settleOrBlock(slice, holderPid, () =>
          sleep(POLL_PAUSE_MS)
        );
      } finally {
        // Released even when the slice parked, so neither transaction outlives
        // the test and the real failure is the one reported.
        release.resolve();
        await Promise.allSettled([invocation, slice]);
      }

      expect(outcome).toEqual({ settled: [EXTERNAL_SESSION_ID] });
      await expect(invocation).resolves.toEqual({
        ok: true,
        value: { state: AgentComponentInvocationSyncAckState.Staged },
      });
      const stored = await withDb((db) =>
        db.sessionDetail.findFirstOrThrow({
          where: {
            computeTargetId: context.computeTargetId,
            externalSessionId: EXTERNAL_SESSION_ID,
          },
          select: {
            artifact: { select: { name: true } },
            _count: { select: { events: true } },
            invocationGenerations: {
              select: { _count: { select: { parts: true } } },
            },
          },
        })
      );
      expect(stored).toEqual({
        artifact: { name: "After" },
        _count: { events: 2 },
        invocationGenerations: [{ _count: { parts: 1 } }],
      });
    });

    it("parks a same-session invocation writer behind a long ingest, then rolls it back as ingestion_failed once its own transaction deadline passes", async () => {
      const { context, firstAck } = await createSessionContext();
      expect(firstAck).toEqual([EXTERNAL_SESSION_ID]);
      const items = buildSessionItems();
      const partInput = (partIndex: number) =>
        buildIncompletePartInput(context, items, partIndex);
      const held = deferred<number>();
      const release = deferred<void>();
      const holder = agentComponentInvocationsService.ingestPart(
        partInput(0),
        async (tx) => {
          const [backend] = await tx.$queryRaw<
            { pid: number }[]
          >`SELECT pg_backend_pid() AS pid`;
          held.resolve(backend.pid);
          await release.promise;
        }
      );
      const holderPid = await held.promise;

      // Faked only after the holder's transaction opened, so the clock that
      // advances below is the waiter's alone.
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const waiter = agentComponentInvocationsService.ingestPart(partInput(1));
      let parked: Awaited<ReturnType<typeof settleOrBlock>>;
      let parkedPastDeadline: Awaited<ReturnType<typeof settleOrBlock>>;
      try {
        parked = await settleOrBlock(waiter, holderPid, yieldToEventLoop);
        await vi.advanceTimersByTimeAsync(INVOCATION_INGEST_TX_OPTIONS.timeout);
        parkedPastDeadline = await settleOrBlock(
          waiter,
          holderPid,
          yieldToEventLoop
        );
      } finally {
        release.resolve();
        await Promise.allSettled([holder, waiter]);
      }

      const blockedOnTheAdvisoryLock = {
        blocked: {
          waitEventType: "Lock",
          waitEvent: "advisory",
          query: expect.stringContaining("pg_advisory_xact_lock"),
        },
      };
      expect(parked).toEqual(blockedOnTheAdvisoryLock);
      expect(parkedPastDeadline).toEqual(blockedOnTheAdvisoryLock);
      await expect(holder).resolves.toEqual({
        ok: true,
        value: { state: AgentComponentInvocationSyncAckState.Staged },
      });
      await expect(waiter).resolves.toEqual({
        ok: false,
        error: AgentComponentInvocationSyncRejectReason.IngestionFailed,
      });
      const stored = await withDb((db) =>
        db.sessionDetail.findFirstOrThrow({
          where: {
            computeTargetId: context.computeTargetId,
            externalSessionId: EXTERNAL_SESSION_ID,
          },
          select: {
            componentInvocationCount: true,
            invocationGenerations: {
              select: { activeAt: true, _count: { select: { parts: true } } },
            },
          },
        })
      );
      expect(stored).toEqual({
        componentInvocationCount: 0,
        invocationGenerations: [{ activeAt: null, _count: { parts: 1 } }],
      });
    });

    it("waits on a session row a pre-advisory-key writer holds FOR UPDATE, then stages once it commits", async () => {
      const { context, firstAck } = await createSessionContext();
      expect(firstAck).toEqual([EXTERNAL_SESSION_ID]);
      const items = buildSessionItems();
      const staged = {
        ok: true,
        value: { state: AgentComponentInvocationSyncAckState.Staged },
      };
      // Part 0 creates the generation, so part 1 inserts no row that references
      // the session row, and only the row lock can make it wait on that row.
      await expect(
        agentComponentInvocationsService.ingestPart(
          buildIncompletePartInput(context, items, 0)
        )
      ).resolves.toEqual(staged);
      const held = deferred<number>();
      const release = deferred<void>();
      const preAdvisoryKeyWriter = withDb.tx(async (tx) => {
        const [row] = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid
          FROM session_detail
          WHERE compute_target_id = ${context.computeTargetId}::uuid
            AND external_session_id = ${EXTERNAL_SESSION_ID}
          FOR UPDATE
        `;
        held.resolve(row.pid);
        await release.promise;
      });
      const preAdvisoryKeyWriterPid = await held.promise;

      const writer = agentComponentInvocationsService.ingestPart(
        buildIncompletePartInput(context, items, 1)
      );
      let outcome: Awaited<ReturnType<typeof settleOrBlock>>;
      try {
        outcome = await settleOrBlock(writer, preAdvisoryKeyWriterPid, () =>
          sleep(POLL_PAUSE_MS)
        );
      } finally {
        release.resolve();
        await Promise.allSettled([preAdvisoryKeyWriter, writer]);
      }

      expect(outcome).toEqual({
        blocked: {
          waitEventType: "Lock",
          waitEvent: "transactionid",
          query: expect.stringContaining("FOR KEY SHARE"),
        },
      });
      await expect(writer).resolves.toEqual(staged);
      const stored = await withDb((db) =>
        db.sessionDetail.findFirstOrThrow({
          where: {
            computeTargetId: context.computeTargetId,
            externalSessionId: EXTERNAL_SESSION_ID,
          },
          select: {
            invocationGenerations: {
              select: { activeAt: true, _count: { select: { parts: true } } },
            },
          },
        })
      );
      expect(stored).toEqual({
        invocationGenerations: [{ activeAt: null, _count: { parts: 2 } }],
      });
    });
  }
);

async function createSessionContext(): Promise<{
  context: SessionContext;
  firstAck: string[];
}> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  const context = {
    organizationId,
    userId: user.id,
    computeTargetId: await createComputeTarget(
      organizationId,
      user.id,
      "iss14750"
    ),
  };
  const firstAck = await ingestChunk(
    context,
    randomUUID(),
    buildSessionChunk({
      externalSessionId: EXTERNAL_SESSION_ID,
      name: "Before",
      eventIds: ["evt-0"],
      dataRevision: 1,
    })
  );
  return { context, firstAck };
}

function buildSessionItems() {
  return [
    buildItem({ sourceSessionId: EXTERNAL_SESSION_ID }),
    buildItem({
      externalInvocationId: "invocation-2",
      sourceSessionId: EXTERNAL_SESSION_ID,
      sequence: 1,
    }),
  ];
}

/**
 * Throws at once when a backend in this worker's database waits on anything
 * but `holderPid`, cancelling that wait first: with the waiter's deadline on a
 * fake clock, nothing else would end it.
 */
async function settleOrBlock<T>(
  work: Promise<T>,
  holderPid: number,
  pause: () => Promise<void>
): Promise<{ settled: T } | { blocked: BlockedBackend }> {
  let settled = false;
  const watched = work.finally(() => {
    settled = true;
  });
  while (!settled) {
    const blocked = await withDb(
      (db) => db.$queryRaw<BlockedRow[]>`
        SELECT pid, pg_blocking_pids(pid) AS "blockedBy",
          wait_event_type AS "waitEventType", wait_event AS "waitEvent", query
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND cardinality(pg_blocking_pids(pid)) > 0
      `
    );
    const onHolder = blocked.find((row) => row.blockedBy.includes(holderPid));
    if (onHolder) {
      const { waitEventType, waitEvent, query } = onHolder;
      return { blocked: { waitEventType, waitEvent, query } };
    }
    if (blocked.length > 0) {
      const pids = blocked.map((row) => row.pid);
      await withDb(
        (db) =>
          db.$queryRaw`SELECT pg_cancel_backend(pid) FROM unnest(${pids}::int[]) AS pid`
      );
      throw new Error(
        `Waiting on a pid other than holder ${holderPid}: ${JSON.stringify(blocked)}`
      );
    }
    await pause();
  }
  return { settled: await watched };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function buildIncompletePartInput(
  context: SessionContext,
  items: ReturnType<typeof buildSessionItems>,
  partIndex: number
) {
  return {
    organizationId: context.organizationId,
    computeTargetId: context.computeTargetId,
    part: buildPart({
      externalSessionId: EXTERNAL_SESSION_ID,
      allItems: items,
      items: [items[partIndex]],
      partIndex,
      // No part completes the generation, so every part that is not refused
      // stages.
      partCount: 3,
    }),
  };
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

type BlockedRow = BlockedBackend & { pid: number; blockedBy: number[] };

const POLL_PAUSE_MS = 20;
