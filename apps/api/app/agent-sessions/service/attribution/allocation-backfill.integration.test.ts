import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { ReconciliationFailureKind } from "@repo/lib/allocation/allocation-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALLOCATION_FIXTURE_DAY_ONE,
  ALLOCATION_FIXTURE_DAY_TWO,
  type AllocationFixture,
  addAllocationRecipient,
  ageStoredAllocation,
  readStoredAllocation,
  readStoredAllocationShares,
  seedAllocationFixture,
  seedAllocationTokenEvents,
  sumBigInts,
} from "@/__tests__/support/agent-sessions/attribution/allocation-backfill.test-db";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { runAllocationBackfill } from "./allocation-backfill";
import { readSessionsNeedingAllocation } from "./allocation-materialization";
import { AttributionBackfillStatus } from "./attribution-backfill";
import { persistSessionAllocationProjection } from "./session-allocation-projection";
import { drainDueSessionAllocationRecomputes } from "./session-allocation-recompute-drain";
import {
  claimDueSessionAllocationRecomputes,
  parkTimedOutSessionAllocationRecomputes,
  releaseParkedSessionAllocationRecomputes,
  SessionAllocationRecomputeErrorCode,
} from "./session-allocation-recompute-queue";
import { allocateSessionUsage } from "./session-allocation-service";

vi.mock(
  "@/lib/feature-flags/server-feature-flag-evaluation",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/feature-flags/server-feature-flag-evaluation")
    >()),
    evaluateServerFeatureFlagForOrganization: vi.fn(() =>
      Promise.resolve(true)
    ),
  })
);

const tracker = createCommittedTestOrganizationTracker();

const PER_SESSION_BUDGET_MS = 240_000;
/** Above every fixture here, so only a case that sets its own budget is bounded by one. */
const TEST_MAX_SESSIONS = 1000;

function queuedSessionIds(organizationId: string): Promise<string[]> {
  return withDb(async (db) => {
    const rows = await db.sessionAllocationRecomputeRequest.findMany({
      orderBy: { sessionArtifactId: "asc" },
      select: { sessionArtifactId: true },
      where: { organizationId },
    });
    return rows.map((row) => row.sessionArtifactId);
  });
}

async function fillAndDrain(
  organizationId: string,
  options: Parameters<typeof runAllocationBackfill>[0] extends infer O
    ? Partial<Omit<O & object, "organizationIds">>
    : never = {}
) {
  const filled = await runAllocationBackfill({
    maxSessions: TEST_MAX_SESSIONS,
    ...options,
    organizationIds: [organizationId],
  });
  const drained = await drainDueSessionAllocationRecomputes({
    deadline: Number.POSITIVE_INFINITY,
    organizationId,
    perSessionBudgetMs: PER_SESSION_BUDGET_MS,
  });
  const settled = await runAllocationBackfill({
    maxSessions: TEST_MAX_SESSIONS,
    ...options,
    organizationIds: [organizationId],
  });
  return { drained, filled, settled };
}

describe.skipIf(!keys().DATABASE_URL)("ISS-13132 allocation backfill", () => {
  afterEach(async () => {
    await tracker.cleanup();
  });

  it("materializes a session the write path never stored, and conserves its usage (AC-1)", async () => {
    const fixture = await seedPriced();

    const { drained, filled, settled } = await fillAndDrain(
      fixture.organizationId
    );

    expect(filled.organizations[fixture.organizationId]?.enqueued).toBe(1);
    expect(drained.recomputed).toBe(1);
    expect(drained.abandoned).toBe(0);

    expect(settled.status).toBe(AttributionBackfillStatus.Completed);
    const counts = settled.organizations[fixture.organizationId];
    expect(counts?.sessions).toBe(1);
    expect(counts?.materialized).toBe(1);

    const expected = await allocateSessionUsage({
      agentSessionId: fixture.agentSessionId,
      organizationId: fixture.organizationId,
    });
    if (!expected.ok) {
      throw new Error(`fixture did not reconcile: ${expected.error.kind}`);
    }
    const shares = await readStoredAllocationShares(fixture);
    const session = await readStoredAllocation(fixture);
    expect(
      sumBigInts(shares.map((row) => row.provenTokens + row.estimatedTokens)) +
        (session?.unattributedTokens ?? 0n)
    ).toBe(BigInt(expected.value.allocation.totalTokens));

    expect(
      new Set(shares.map((row) => row.bucketStart.toISOString())).size
    ).toBe(2);
  });

  it("rewrites the same values on a second pass rather than accumulating (AC-1)", async () => {
    const fixture = await seedPriced();

    await fillAndDrain(fixture.organizationId);
    const first = await readStoredAllocationShares(fixture);
    expect(first.length).toBeGreaterThan(0);

    const second = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [fixture.organizationId],
    });
    expect(second.organizations[fixture.organizationId]?.enqueued).toBe(0);
    expect(second.organizations[fixture.organizationId]?.materialized).toBe(1);

    await ageStoredAllocation(fixture);
    const { drained: redone } = await fillAndDrain(fixture.organizationId);
    expect(redone.recomputed).toBe(1);

    const after = await readStoredAllocationShares(fixture);
    expect(after).toHaveLength(first.length);
    expect(
      after.map((row) => [
        row.recipientArtifactId,
        row.bucketStart.toISOString(),
        row.provenTokens,
        row.estimatedTokens,
        row.provenCostMicros,
        row.estimatedCostMicros,
      ])
    ).toEqual(
      first.map((row) => [
        row.recipientArtifactId,
        row.bucketStart.toISOString(),
        row.provenTokens,
        row.estimatedTokens,
        row.provenCostMicros,
        row.estimatedCostMicros,
      ])
    );
  });

  it("keeps a timed-out session's stored allocation and parks it for separate handling", async () => {
    const fixture = await seedPriced();
    await fillAndDrain(fixture.organizationId);
    const stored = await readStoredAllocationShares(fixture);
    expect(stored.length).toBeGreaterThan(0);
    await ageStoredAllocation(fixture);

    await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [fixture.organizationId],
    });
    const drained = await drainDueSessionAllocationRecomputes({
      deadline: Number.POSITIVE_INFINITY,
      organizationId: fixture.organizationId,
      perSessionBudgetMs: 0,
    });

    expect(drained.rescheduled).toBe(1);
    expect(drained.recomputed).toBe(0);

    expect(await readStoredAllocationShares(fixture)).toEqual(stored);
    const parked = await withDb((db) =>
      db.sessionAllocationRecomputeRequest.findUnique({
        where: { sessionArtifactId: fixture.agentSessionId },
      })
    );
    expect(parked?.lastErrorCode).toBe(
      SessionAllocationRecomputeErrorCode.StatementTimeout
    );
    expect(
      (
        await claimDueSessionAllocationRecomputes(10, {
          organizationId: fixture.organizationId,
        })
      ).claims
    ).toEqual([]);
  });

  it("strands a parked session until the retry route releases it", async () => {
    const fixture = await seedPriced();
    await parkTimedOutSessionAllocationRecomputes({
      observedGenerations: new Map(),
      organizationId: fixture.organizationId,
      sessionIds: [fixture.agentSessionId],
    });

    await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [fixture.organizationId],
    });
    const stranded = await drainDueSessionAllocationRecomputes({
      deadline: Number.POSITIVE_INFINITY,
      organizationId: fixture.organizationId,
      perSessionBudgetMs: PER_SESSION_BUDGET_MS,
    });
    expect(stranded.recomputed).toBe(0);
    expect(await readStoredAllocation(fixture)).toBeNull();

    expect(
      await releaseParkedSessionAllocationRecomputes({
        limit: 10,
        organizationId: fixture.organizationId,
      })
    ).toEqual([fixture.agentSessionId]);
    const retried = await drainDueSessionAllocationRecomputes({
      deadline: Number.POSITIVE_INFINITY,
      organizationId: fixture.organizationId,
      perSessionBudgetMs: PER_SESSION_BUDGET_MS,
    });

    expect(retried.recomputed).toBe(1);

    expect(
      await withDb((db) =>
        db.sessionAllocationRecomputeRequest.findUnique({
          where: { sessionArtifactId: fixture.agentSessionId },
        })
      )
    ).toBeNull();
  });

  it("clears a parked session's mark from the store itself, with no release first", async () => {
    const fixture = await seedPriced();
    await parkTimedOutSessionAllocationRecomputes({
      observedGenerations: new Map(),
      organizationId: fixture.organizationId,
      sessionIds: [fixture.agentSessionId],
    });
    expect(
      (
        await withDb((db) =>
          db.sessionAllocationRecomputeRequest.findUnique({
            where: { sessionArtifactId: fixture.agentSessionId },
          })
        )
      )?.lastErrorCode
    ).toBe(SessionAllocationRecomputeErrorCode.StatementTimeout);

    const outcome = await persistSessionAllocationProjection({
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
      organizationId: fixture.organizationId,
    });

    expect(outcome.stored).toBe(true);
    expect(
      await withDb((db) =>
        db.sessionAllocationRecomputeRequest.findUnique({
          where: { sessionArtifactId: fixture.agentSessionId },
        })
      )
    ).toBeNull();
  });

  /**
   * The counterpart: a store clears only the timeout park. A writer's sibling
   * expansion stores a session whatever its queue state, so a store that
   * deleted an `ambiguous_source` park would let the next enqueue revive what
   * only a human may (whitlockk, #10298); `abandoned` and `not_reconciled` wait
   * for that enqueue to release them instead.
   */
  it.each([
    SessionAllocationRecomputeErrorCode.Abandoned,
    SessionAllocationRecomputeErrorCode.AmbiguousSource,
    SessionAllocationRecomputeErrorCode.NotReconciled,
  ])("keeps a %s park through a successful store", async (parkedAs) => {
    const fixture = await seedPriced();
    await parkTimedOutSessionAllocationRecomputes({
      observedGenerations: new Map(),
      organizationId: fixture.organizationId,
      sessionIds: [fixture.agentSessionId],
    });
    await withDb((db) =>
      db.sessionAllocationRecomputeRequest.update({
        where: { sessionArtifactId: fixture.agentSessionId },
        data: { lastErrorCode: parkedAs },
      })
    );

    const outcome = await persistSessionAllocationProjection({
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
      organizationId: fixture.organizationId,
    });

    expect(outcome.stored).toBe(true);
    expect(
      (
        await withDb((db) =>
          db.sessionAllocationRecomputeRequest.findUnique({
            where: { sessionArtifactId: fixture.agentSessionId },
          })
        )
      )?.lastErrorCode
    ).toBe(parkedAs);
  });

  it("replaces the stored shares when improved evidence adds a recipient, keeping proven and estimated apart (AC-5)", async () => {
    const fixture = await seedPriced();
    await fillAndDrain(fixture.organizationId);
    const before = await readStoredAllocationShares(fixture);
    const beforeTokens = sumBigInts(
      before.map((row) => row.provenTokens + row.estimatedTokens)
    );

    const secondRecipient = await addAllocationRecipient(fixture);
    await ageStoredAllocation(fixture);
    await fillAndDrain(fixture.organizationId);

    const after = await readStoredAllocationShares(fixture);
    expect(new Set(after.map((row) => row.recipientArtifactId))).toEqual(
      new Set([fixture.recipientArtifactId, secondRecipient])
    );

    expect(
      sumBigInts(after.map((row) => row.provenTokens + row.estimatedTokens))
    ).toBe(beforeTokens);
    const session = await readStoredAllocation(fixture);
    expect(
      sumBigInts(after.map((row) => row.provenTokens + row.estimatedTokens)) +
        (session?.unattributedTokens ?? 0n)
    ).toBe(session?.measuredTokens);

    const recomputed = await allocateSessionUsage({
      agentSessionId: fixture.agentSessionId,
      organizationId: fixture.organizationId,
    });
    if (!recomputed.ok) {
      throw new Error(`fixture did not reconcile: ${recomputed.error.kind}`);
    }
    expect(recomputed.value.allocation.recipients).toHaveLength(2);
    for (const recipient of recomputed.value.allocation.recipients) {
      const rows = after.filter(
        (row) => row.recipientArtifactId === recipient.recipientKey
      );
      expect(sumBigInts(rows.map((row) => row.provenTokens))).toBe(
        BigInt(recipient.provenTokens)
      );
      expect(sumBigInts(rows.map((row) => row.estimatedTokens))).toBe(
        BigInt(recipient.estimatedTokens)
      );
    }
  });

  it("records and skips a session the kernel refuses, and stores no zero for it (AC-3)", async () => {
    const good = await seedPriced();
    const bad = await seedAllocationFixture(good.organizationId, {
      sessionLabel: "refused",
    });

    await seedAllocationTokenEvents(bad, [
      {
        atMs: ALLOCATION_FIXTURE_DAY_ONE,
        cost: "-0.000300",
        id: "negative",
        inputTokens: 100n,
      },
    ]);
    const refused = await allocateSessionUsage({
      agentSessionId: bad.agentSessionId,
      organizationId: bad.organizationId,
    });
    expect(refused.ok).toBe(false);
    expect(refused.ok ? undefined : refused.error.kind).toBe(
      ReconciliationFailureKind.InvalidPrice
    );

    const { drained, filled, settled } = await fillAndDrain(
      good.organizationId
    );

    // The fill enqueued both and the drain attempted both; the refusal did not

    // Running however complete the fill was.
    expect(filled.organizations[good.organizationId]?.enqueued).toBe(2);
    // Only the stored one counts as recomputed. ISS-14393: the refusal is
    // PARKED, where it used to settle as recomputed — which deleted its
    // request, so the next fleet selection returned the session again and the
    // drain refused it again, for ever. This assertion read 2 under that
    // behaviour.
    expect(drained.recomputed).toBe(1);
    expect(drained.rescheduled).toBe(1);
    expect(drained.abandoned).toBe(0);
    const refusedRequest = await withDb((db) =>
      db.sessionAllocationRecomputeRequest.findUnique({
        where: { sessionArtifactId: bad.agentSessionId },
      })
    );
    expect(refusedRequest?.lastErrorCode).toBe(
      SessionAllocationRecomputeErrorCode.NotReconciled
    );
    // The park is what converges the loop: holding a request excludes the
    // session from the next selection.
    expect(
      (
        await readSessionsNeedingAllocation({
          limit: 1000,
          organizationIds: [good.organizationId],
        })
      ).map((row) => row.sessionArtifactId)
    ).not.toContain(bad.agentSessionId);
    expect(settled.status).toBe(AttributionBackfillStatus.Running);
    expect(settled.organizations[good.organizationId]?.materialized).toBe(1);

    expect(await readStoredAllocation(bad)).toBeNull();
    expect(await readStoredAllocationShares(bad)).toHaveLength(0);
    expect(await readStoredAllocation(good)).not.toBeNull();

    expect(settled.organizations[good.organizationId]?.sessions).toBe(2);
  });

  it("resumes rather than restarts when the session budget stops it (AC-1)", async () => {
    const first = await seedPriced();
    const second = await seedAllocationFixture(first.organizationId, {
      sessionLabel: "second",
    });
    await seedAllocationTokenEvents(second, [
      {
        atMs: ALLOCATION_FIXTURE_DAY_ONE,
        cost: "0.000300",
        id: "s2",
        inputTokens: 200n,
      },
    ]);

    const { filled: stopped, settled: afterStopped } = await fillAndDrain(
      first.organizationId,
      { maxSessions: 1 }
    );
    expect(stopped.organizations[first.organizationId]?.enqueued).toBe(1);
    expect(afterStopped.status).toBe(AttributionBackfillStatus.Running);
    expect(afterStopped.organizations[first.organizationId]?.materialized).toBe(
      1
    );
    const firstStored = (await readStoredAllocation(first)) !== null;
    const secondStored = (await readStoredAllocation(second)) !== null;
    expect(firstStored).not.toBe(secondStored);
    const unstored = firstStored ? second : first;
    expect(await queuedSessionIds(first.organizationId)).toEqual([
      unstored.agentSessionId,
    ]);

    const { filled: resumed, settled: afterResumed } = await fillAndDrain(
      first.organizationId
    );
    expect(resumed.organizations[first.organizationId]?.enqueued).toBe(0);
    expect(afterResumed.status).toBe(AttributionBackfillStatus.Completed);
    expect(afterResumed.organizations[first.organizationId]?.materialized).toBe(
      2
    );
    for (const fixture of [first, second]) {
      expect(await readStoredAllocation(fixture)).not.toBeNull();
    }
  });

  it("reports each organization separately and stores nothing across them (AC-4, AC-6)", async () => {
    const mine = await seedPriced();
    const theirs = await seedPriced();

    for (const fixture of [mine, theirs]) {
      await fillAndDrain(fixture.organizationId);
    }
    const outcome = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [mine.organizationId, theirs.organizationId],
    });

    for (const fixture of [mine, theirs]) {
      const counts = outcome.organizations[fixture.organizationId];
      expect(counts?.sessions).toBe(1);
      expect(counts?.materialized).toBe(1);

      expect(counts?.enqueued).toBe(0);
    }
    const crossOrganization = await withDb((db) =>
      db.agentSessionAllocationShare.findMany({
        where: {
          organizationId: mine.organizationId,
          sessionArtifactId: theirs.agentSessionId,
        },
      })
    );
    expect(crossOrganization).toHaveLength(0);
    const ours = await readStoredAllocationShares(mine);
    expect(ours.length).toBeGreaterThan(0);
    expect(
      ours.every((row) => row.organizationId === mine.organizationId)
    ).toBe(true);
  });
});

async function seedPriced(): Promise<AllocationFixture> {
  const organizationId = await tracker.create();
  const fixture = await seedAllocationFixture(organizationId);
  await seedAllocationTokenEvents(fixture, [
    {
      atMs: ALLOCATION_FIXTURE_DAY_ONE,
      cost: "0.000300",
      id: "e1",
      inputTokens: 100n,
    },
    {
      atMs: ALLOCATION_FIXTURE_DAY_TWO,
      cost: "0.000900",
      id: "e2",
      inputTokens: 300n,
    },
  ]);
  return fixture;
}
