import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readStoredAllocation } from "@/__tests__/support/agent-sessions/attribution/allocation-ingest.test-fixtures";
import { ownedUsageOrganization } from "@/__tests__/support/agent-sessions/attribution/owned-usage.test-fixtures";
import {
  createRecomputeQueueHarness,
  RECOMPUTE_QUEUE_NOW as NOW,
  type RecomputeQueueSessions,
  RECOMPUTE_QUEUE_STARTED_AT as STARTED_AT,
} from "@/__tests__/support/agent-sessions/attribution/recompute-queue.test-harness";
import { createTestSessionDetail } from "@/__tests__/utils/db-helpers";
import {
  type AllocationProjectionOutcome,
  AllocationProjectionSkip,
  persistSessionAllocationProjection,
} from "./session-allocation-projection";
import {
  drainClaimedSessionAllocationRecompute,
  drainDueSessionAllocationRecomputes,
  SessionAllocationDrainStop,
  SessionAllocationRecomputeOutcome,
} from "./session-allocation-recompute-drain";
import {
  claimDueSessionAllocationRecomputes,
  countClaimableSessionAllocationRecomputes,
  enqueueSessionAllocationRecomputes,
  parkAmbiguousSourceSessionAllocationRecomputes,
  parkTimedOutSessionAllocationRecomputes,
  readSessionAllocationRecomputeGenerations,
  releaseParkedSessionAllocationRecomputes,
  releaseSessionAllocationRecomputeClaims,
  rescheduleSessionAllocationRecompute,
  SESSION_ALLOCATION_RECOMPUTE_CLAIM_LEASE_MS,
  SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS,
  SessionAllocationRecomputeErrorCode,
  SessionAllocationRecomputeSettlement,
  sessionAllocationRecomputeBackoffMs,
  settleSessionAllocationRecompute,
} from "./session-allocation-recompute-queue";

const PER_SESSION_BUDGET_MS = 240_000;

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

vi.mock("./session-allocation-projection", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./session-allocation-projection")>();
  return {
    ...actual,
    persistSessionAllocationProjection: vi.fn(
      actual.persistSessionAllocationProjection
    ),
  };
});

const SETTLED_AT = new Date(NOW.getTime() + 2000);
const FENCED_BUDGET = { ownBudget: true, now: () => SETTLED_AT.getTime() };
const POPULATED_QUEUE_SIZE = 100;
const UNKNOWN_SESSION = "ffffffff-ffff-7fff-8fff-ffffffffffff";
const STORED: AllocationProjectionOutcome = {
  stored: true,
  firstAllocation: true,
  shareRows: 1,
  recipientCount: 1,
};
const FAILED: AllocationProjectionOutcome = {
  stored: false,
  skip: AllocationProjectionSkip.Failed,
};
const { tracker, twoSessions, enqueue } = createRecomputeQueueHarness();

function readRequest(agentSessionId: string) {
  return withDb((db) =>
    db.sessionAllocationRecomputeRequest.findUnique({
      where: { sessionArtifactId: agentSessionId },
    })
  );
}

function requestCount(organizationId: string) {
  return withDb((db) =>
    db.sessionAllocationRecomputeRequest.count({ where: { organizationId } })
  );
}

function claimBatch(organizationId: string, now = NOW) {
  return claimDueSessionAllocationRecomputes(10, { organizationId, now });
}

async function claim(organizationId: string, now = NOW) {
  return (await claimBatch(organizationId, now)).claims;
}

function afterLease(from: Date) {
  return new Date(from.getTime() + SESSION_ALLOCATION_RECOMPUTE_CLAIM_LEASE_MS);
}

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13664 session allocation recompute queue",
  () => {
    afterEach(async () => {
      vi.mocked(persistSessionAllocationProjection).mockReset();
      await tracker.cleanup();
    });

    it("writes one row per named session of the organization, skipping ones it cannot see", async () => {
      const { organizationId, first, second } = await twoSessions();
      const other = await twoSessions();

      const written = await enqueue(
        organizationId,
        [
          first.agentSessionId,
          second.agentSessionId,
          first.agentSessionId,
          UNKNOWN_SESSION,
          other.first.agentSessionId,
        ],
        { pending: [second.agentSessionId] }
      );

      expect(written).toBe(2);
      expect(await requestCount(organizationId)).toBe(2);
      expect(await requestCount(other.organizationId)).toBe(0);
      expect(
        (await readRequest(first.agentSessionId))?.implementationPending
      ).toBe(false);
      expect(
        (await readRequest(second.agentSessionId))?.implementationPending
      ).toBe(true);
    });

    it("folds a repeat enqueue into the waiting row, keeping its backoff and fencing the claim", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId], {
        pending: [first.agentSessionId],
      });
      const [held] = await claim(organizationId);
      await rescheduleSessionAllocationRecompute(
        held,
        SessionAllocationRecomputeErrorCode.ProjectionFailed,
        NOW
      );
      const backedOff = await readRequest(first.agentSessionId);

      await enqueue(organizationId, [first.agentSessionId], {
        at: new Date(NOW.getTime() + 1000),
      });

      const folded = await readRequest(first.agentSessionId);
      expect(await requestCount(organizationId)).toBe(1);
      expect(folded?.implementationPending).toBe(false);
      expect(folded?.attempts).toBe(1);
      expect(folded?.nextAttemptAt).toEqual(backedOff?.nextAttemptAt);
      expect(folded?.claimGeneration).toBe(held.claimGeneration + 1);
      expect(await settleSessionAllocationRecompute(held)).toBe(
        SessionAllocationRecomputeSettlement.StaleClaim
      );
    });

    it("fences a held claim that never failed without giving back its attempt, before or after the claim goes stale", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const [held] = await claim(organizationId);
      expect(held.attempts).toBe(1);

      await enqueue(organizationId, [first.agentSessionId], {
        at: new Date(NOW.getTime() + 1000),
      });

      const refolded = await readRequest(first.agentSessionId);
      expect(refolded?.attempts).toBe(1);
      expect(refolded?.claimGeneration).toBe(held.claimGeneration + 1);
      expect(refolded?.claimedAt).toBeNull();
      expect(
        await rescheduleSessionAllocationRecompute(
          held,
          SessionAllocationRecomputeErrorCode.ProjectionFailed,
          new Date(NOW.getTime() + 2000)
        )
      ).toBe(SessionAllocationRecomputeSettlement.StaleClaim);

      await enqueue(organizationId, [first.agentSessionId], {
        at: new Date(NOW.getTime() + 3000),
      });
      expect((await readRequest(first.agentSessionId))?.attempts).toBe(1);
    });

    it("keeps the held claim's attempt when a write re-enqueues a row that already failed once", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const [failed] = await claim(organizationId);
      await rescheduleSessionAllocationRecompute(
        failed,
        SessionAllocationRecomputeErrorCode.ProjectionFailed,
        NOW
      );
      const afterBackoff = new Date(NOW.getTime() + 121_000);
      const [held] = await claim(organizationId, afterBackoff);
      expect(held.attempts).toBe(2);

      await enqueue(organizationId, [first.agentSessionId], {
        at: new Date(afterBackoff.getTime() + 1000),
      });

      const refolded = await readRequest(first.agentSessionId);
      expect(refolded?.attempts).toBe(2);
      expect(refolded?.claimGeneration).toBe(held.claimGeneration + 1);
      expect(refolded?.claimedAt).toBeNull();
    });

    it("keeps the attempt of a claim whose lease ran out when a write re-enqueues it", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const [failed] = await claim(organizationId);
      await rescheduleSessionAllocationRecompute(
        failed,
        SessionAllocationRecomputeErrorCode.ProjectionFailed,
        NOW
      );
      const afterBackoff = new Date(NOW.getTime() + 121_000);
      const [dead] = await claim(organizationId, afterBackoff);
      expect(dead.attempts).toBe(2);

      await enqueue(organizationId, [first.agentSessionId], {
        at: new Date(
          afterBackoff.getTime() +
            SESSION_ALLOCATION_RECOMPUTE_CLAIM_LEASE_MS +
            1
        ),
      });

      expect((await readRequest(first.agentSessionId))?.attempts).toBe(2);
    });

    it("keeps a dead claim's attempt on re-enqueue even when no attempt recorded a failure", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const [dead] = await claim(organizationId);
      expect(dead.attempts).toBe(1);

      await enqueue(organizationId, [first.agentSessionId], {
        at: afterLease(NOW),
      });
      const refolded = await readRequest(first.agentSessionId);
      expect(refolded?.attempts).toBe(1);
      expect(refolded?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.ClaimExpired
      );

      const [live] = await claim(organizationId, afterLease(NOW));
      await enqueue(organizationId, [first.agentSessionId], {
        at: new Date(afterLease(NOW).getTime() + 1000),
      });
      expect(live.attempts).toBe(2);
      expect((await readRequest(first.agentSessionId))?.attempts).toBe(2);
    });

    it("abandons in the claim a request whose last claim died at the attempt limit", async () => {
      const { organizationId, first, second } = await twoSessions();
      await enqueue(organizationId, [
        first.agentSessionId,
        second.agentSessionId,
      ]);
      await claim(organizationId);
      await withDb((db) =>
        db.sessionAllocationRecomputeRequest.update({
          where: { sessionArtifactId: first.agentSessionId },
          data: { attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS },
        })
      );

      const batch = await claimBatch(organizationId, afterLease(NOW));

      expect(batch.abandoned.map((dead) => dead.agentSessionId)).toEqual([
        first.agentSessionId,
      ]);
      expect(batch.abandoned[0]?.attempts).toBe(
        SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS
      );
      expect(batch.claims.map((held) => held.agentSessionId)).toEqual([
        second.agentSessionId,
      ]);
      expect(batch.claims[0]?.attempts).toBe(2);

      const abandoned = await readRequest(first.agentSessionId);
      expect(abandoned?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.Abandoned
      );
      expect(abandoned?.claimedAt).toBeNull();
      expect((await readRequest(second.agentSessionId))?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.ClaimExpired
      );
    });

    it("does not claim a request parked by abandonment again", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      await claim(organizationId);
      await withDb((db) =>
        db.sessionAllocationRecomputeRequest.update({
          where: { sessionArtifactId: first.agentSessionId },
          data: { attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS },
        })
      );
      await claimBatch(organizationId, afterLease(NOW));

      const batch = await claimBatch(organizationId, afterLease(NOW));

      expect(batch.claims).toEqual([]);
      expect(batch.abandoned).toEqual([]);
      expect((await readRequest(first.agentSessionId))?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.Abandoned
      );
    });

    it("leaves an abandoned park for a human rather than releasing it", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      await claim(organizationId);
      await withDb((db) =>
        db.sessionAllocationRecomputeRequest.update({
          where: { sessionArtifactId: first.agentSessionId },
          data: { attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS },
        })
      );
      await claimBatch(organizationId, afterLease(NOW));

      const released = await releaseParkedSessionAllocationRecomputes({
        limit: 10,
        organizationId,
      });

      expect(released).toEqual([]);
      expect((await readRequest(first.agentSessionId))?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.Abandoned
      );
    });

    it("claims the session a release just unparked, not the backlog it sorts behind", async () => {
      const { organizationId, first, second, released } =
        await releasedParkBehindBacklog();
      expect(released).toEqual([first.agentSessionId]);

      const batch = await claimDueSessionAllocationRecomputes(1, {
        now: CLAIMED_AT,
        organizationId,
        sessionIds: [first.agentSessionId],
      });

      expect(batch.claims.map((claim) => claim.agentSessionId)).toEqual([
        first.agentSessionId,
      ]);
      expect((await readRequest(second.agentSessionId))?.claimedAt).toBeNull();
    });

    it("takes the backlog instead when the same claim is not narrowed", async () => {
      const { organizationId, first, second, released } =
        await releasedParkBehindBacklog();
      expect(released).toEqual([first.agentSessionId]);

      const batch = await claimDueSessionAllocationRecomputes(1, {
        now: CLAIMED_AT,
        organizationId,
      });

      expect(batch.claims.map((claim) => claim.agentSessionId)).toEqual([
        second.agentSessionId,
      ]);
      expect((await readRequest(first.agentSessionId))?.claimedAt).toBeNull();
    });

    it("claims nothing for an empty session scope while work is due", async () => {
      const { organizationId, first, released } =
        await releasedParkBehindBacklog();
      expect(released).toEqual([first.agentSessionId]);

      const batch = await claimDueSessionAllocationRecomputes(10, {
        now: CLAIMED_AT,
        organizationId,
        sessionIds: [],
      });

      expect(batch.claims).toEqual([]);
      expect(batch.abandoned).toEqual([]);
      expect(
        await countClaimableSessionAllocationRecomputes({
          now: CLAIMED_AT,
          organizationId,
        })
      ).toBe(2);
    });

    it("does not let a late settle delete a request written after the one it claimed", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const [late] = await claim(organizationId);
      await enqueue(organizationId, [first.agentSessionId], {
        at: new Date(NOW.getTime() + 1000),
      });
      const [settledFirst] = await claim(
        organizationId,
        new Date(NOW.getTime() + 2000)
      );
      expect(await settleSessionAllocationRecompute(settledFirst)).toBe(
        SessionAllocationRecomputeSettlement.Settled
      );
      await enqueue(organizationId, [first.agentSessionId], {
        at: new Date(NOW.getTime() + 3000),
      });
      const [fresh] = await claim(
        organizationId,
        new Date(NOW.getTime() + 4000)
      );
      expect(fresh.claimGeneration).toBe(late.claimGeneration);

      expect(await settleSessionAllocationRecompute(late)).toBe(
        SessionAllocationRecomputeSettlement.StaleClaim
      );
      expect((await readRequest(first.agentSessionId))?.requestId).toBe(
        fresh.requestId
      );
    });

    it("claims only due rows of the organization, and a claim whose lease ran out", async () => {
      const { organizationId, first, second } = await twoSessions();
      const other = await twoSessions();
      await enqueue(organizationId, [
        first.agentSessionId,
        second.agentSessionId,
      ]);
      await enqueue(other.organizationId, [other.first.agentSessionId]);

      const claimed = await claim(organizationId);
      expect(new Set(claimed.map((held) => held.agentSessionId))).toEqual(
        new Set([first.agentSessionId, second.agentSessionId])
      );
      expect(claimed.every((held) => held.attempts === 1)).toBe(true);
      expect(await claim(organizationId)).toEqual([]);

      const reclaimed = await claim(
        organizationId,
        new Date(NOW.getTime() + SESSION_ALLOCATION_RECOMPUTE_CLAIM_LEASE_MS)
      );
      expect(reclaimed).toHaveLength(2);
      expect(reclaimed.every((held) => held.attempts === 2)).toBe(true);
    });

    it("backs a rescheduled row off and returns a released one uncounted", async () => {
      const { organizationId, first, second } = await twoSessions();
      await enqueue(organizationId, [
        first.agentSessionId,
        second.agentSessionId,
      ]);
      const claims = await claim(organizationId);
      const rescheduled = claims.find(
        (held) => held.agentSessionId === first.agentSessionId
      );
      const released = claims.find(
        (held) => held.agentSessionId === second.agentSessionId
      );
      if (!(rescheduled && released)) {
        throw new Error("both sessions should have been claimed");
      }

      expect(
        await rescheduleSessionAllocationRecompute(
          rescheduled,
          SessionAllocationRecomputeErrorCode.GateUnavailable,
          NOW
        )
      ).toBe(SessionAllocationRecomputeSettlement.Settled);
      expect(
        await releaseSessionAllocationRecomputeClaims([released], NOW)
      ).toBe(1);

      const backedOff = await readRequest(first.agentSessionId);
      expect(backedOff?.claimedAt).toBeNull();
      expect(backedOff?.attempts).toBe(0);
      expect(backedOff?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.GateUnavailable
      );
      expect(backedOff?.nextAttemptAt).toEqual(
        new Date(NOW.getTime() + 120_000)
      );
      const returned = await readRequest(second.agentSessionId);
      expect(returned?.claimedAt).toBeNull();
      expect(returned?.attempts).toBe(0);
      expect(returned?.lastErrorCode).toBeNull();

      expect(returned?.nextAttemptAt).toEqual(NOW);
      expect(
        (await claim(organizationId)).map((held) => held.agentSessionId)
      ).toEqual([second.agentSessionId]);
    });

    it("puts a released claim behind a session enqueued after it", async () => {
      const { organizationId, first, second } = await twoSessions();
      const released = new Date(NOW.getTime() + 60_000);
      await enqueue(organizationId, [first.agentSessionId]);
      const [held] = await claim(organizationId);
      if (!held) {
        throw new Error("the first session should have been claimed");
      }

      await enqueue(organizationId, [second.agentSessionId], {
        at: new Date(NOW.getTime() + 30_000),
      });
      expect(
        await releaseSessionAllocationRecomputeClaims([held], released)
      ).toBe(1);

      expect(await readRequest(first.agentSessionId)).toMatchObject({
        attempts: 0,
        claimedAt: null,
        lastErrorCode: null,
        nextAttemptAt: released,
      });
      expect(
        (await claim(organizationId, new Date(NOW.getTime() + 120_000))).map(
          (claimed) => claimed.agentSessionId
        )
      ).toEqual([second.agentSessionId, first.agentSessionId]);
    });

    it("puts a released claim a re-enqueue fenced behind a session enqueued after it", async () => {
      const { organizationId, first, second } = await twoSessions();
      const released = new Date(NOW.getTime() + 60_000);
      await enqueue(organizationId, [first.agentSessionId]);
      const [held] = await claim(organizationId);
      if (!held) {
        throw new Error("the first session should have been claimed");
      }
      await enqueue(organizationId, [second.agentSessionId], {
        at: new Date(NOW.getTime() + 30_000),
      });
      await enqueue(organizationId, [first.agentSessionId], {
        at: new Date(NOW.getTime() + 40_000),
      });
      expect((await readRequest(first.agentSessionId))?.attempts).toBe(1);

      expect(
        await releaseSessionAllocationRecomputeClaims([held], released)
      ).toBe(0);

      expect(await readRequest(first.agentSessionId)).toMatchObject({
        attempts: 0,
        claimedAt: null,
        nextAttemptAt: released,
      });
      expect(
        (await claim(organizationId, new Date(NOW.getTime() + 120_000))).map(
          (claimed) => claimed.agentSessionId
        )
      ).toEqual([second.agentSessionId, first.agentSessionId]);
    });

    it("hands a batch back in queue order once the planner has statistics for a populated queue", async () => {
      const org = await ownedUsageOrganization(tracker);
      const queued: { agentSessionId: string; at: Date }[] = [];
      for (let index = 0; index < POPULATED_QUEUE_SIZE; index += 1) {
        const agentSessionId = await createTestSessionDetail({
          organizationId: org.id,
          userId: org.userId,
          label: `populated-${index}`,
          sessionTimestamp: STARTED_AT,
        });

        const at = new Date(NOW.getTime() - index * 1000);
        await enqueue(org.id, [agentSessionId], { at });
        queued.push({ agentSessionId, at });
      }
      await withDb(
        (db) => db.$executeRaw`ANALYZE session_allocation_recompute_requests`
      );
      const inQueueOrder = [...queued].sort(
        (a, b) => a.at.getTime() - b.at.getTime()
      );

      const claimed = await claim(org.id, new Date(NOW.getTime() + 60_000));

      expect(claimed.map((entry) => entry.agentSessionId)).toEqual(
        inQueueOrder.slice(0, 10).map((entry) => entry.agentSessionId)
      );
    });

    it("parks a timed-out session where no claim takes it, and a later write leaves it parked", async () => {
      const { organizationId, first, second } = await twoSessions();
      const other = await twoSessions();

      const parked = await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId,
          sessionIds: [
            first.agentSessionId,
            other.first.agentSessionId,
            UNKNOWN_SESSION,
          ],
        },
        NOW
      );
      await enqueue(organizationId, [
        first.agentSessionId,
        second.agentSessionId,
      ]);

      expect(parked).toBe(1);
      expect(await requestCount(other.organizationId)).toBe(0);
      expect((await readRequest(first.agentSessionId))?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.StatementTimeout
      );
      expect(
        (await claim(organizationId, afterLease(NOW))).map(
          (held) => held.agentSessionId
        )
      ).toEqual([second.agentSessionId]);
    });

    it("parks a session already claimed, so the claim settles stale instead of deleting the record", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const [held] = await claim(organizationId);

      await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations: await readSessionAllocationRecomputeGenerations([
            first.agentSessionId,
          ]),
          organizationId,
          sessionIds: [first.agentSessionId],
        },
        NOW
      );

      expect(await settleSessionAllocationRecompute(held)).toBe(
        SessionAllocationRecomputeSettlement.StaleClaim
      );
      const record = await readRequest(first.agentSessionId);
      expect(record?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.StatementTimeout
      );
      expect(record?.claimedAt).toBeNull();
    });

    it("parks the claimed session, keeping its stored projection, when its statement cannot start in time", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      await drainDueSessionAllocationRecomputes({
        deadline: Number.POSITIVE_INFINITY,
        organizationId,
        perSessionBudgetMs: PER_SESSION_BUDGET_MS,
      });
      const stored = await readStoredAllocation(first);
      expect(stored?.measuredTokens).toBe(10n);
      await enqueue(organizationId, [first.agentSessionId]);
      const [held] = await claim(organizationId);

      const outcome = await drainClaimedSessionAllocationRecompute(
        held,
        () => false,

        { ownBudget: true, statementDeadline: NOW.getTime() }
      );

      expect(outcome).toBe(SessionAllocationRecomputeOutcome.Rescheduled);
      expect((await readRequest(first.agentSessionId))?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.StatementTimeout
      );
      expect(await readStoredAllocation(first)).toEqual(stored);
    });

    it("stores the enqueued session's projection only when the drain runs, then empties the queue", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueueSessionAllocationRecomputes({
        organizationId,
        sessionIds: [first.agentSessionId],
        implementationPendingSessionIds: new Set(),
      });
      expect(await readStoredAllocation(first)).toBeNull();

      const summary = await drainDueSessionAllocationRecomputes({
        deadline: Number.POSITIVE_INFINITY,
        organizationId,
        perSessionBudgetMs: PER_SESSION_BUDGET_MS,
      });

      expect(summary[SessionAllocationRecomputeOutcome.Recomputed]).toBe(1);
      expect(summary.stoppedBy).toBe(SessionAllocationDrainStop.QueueEmpty);
      expect(summary.queueDepthAtStart).toBe(1);
      expect(summary.queueDepthAtEnd).toBe(0);
      expect((await readStoredAllocation(first))?.measuredTokens).toBe(10n);
      expect(await requestCount(organizationId)).toBe(0);
    });

    it("reports the run deadline and the work still due when it cannot start", async () => {
      const { organizationId, first, second } = await twoSessions();
      await enqueue(organizationId, [
        first.agentSessionId,
        second.agentSessionId,
      ]);

      const summary = await drainDueSessionAllocationRecomputes({
        deadline: NOW.getTime(),
        now: () => NOW.getTime(),
        organizationId,
        perSessionBudgetMs: PER_SESSION_BUDGET_MS,
      });

      expect(summary.stoppedBy).toBe(SessionAllocationDrainStop.RunDeadline);
      expect(summary.queueDepthAtStart).toBe(2);
      expect(summary.queueDepthAtEnd).toBe(2);
      expect(summary[SessionAllocationRecomputeOutcome.Recomputed]).toBe(0);
      expect(await readStoredAllocation(first)).toBeNull();
    });

    it("abandons a session whose projection keeps failing though a write re-enqueues it during every attempt", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      let attemptAt = NOW;
      vi.mocked(persistSessionAllocationProjection).mockImplementation(
        async () => {
          await enqueue(organizationId, [first.agentSessionId], {
            at: new Date(attemptAt.getTime() + 1000),
          });
          return { stored: false, skip: AllocationProjectionSkip.Failed };
        }
      );

      const outcomes: SessionAllocationRecomputeOutcome[] = [];
      for (
        let attempt = 1;
        attempt <= SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS + 1;
        attempt += 1
      ) {
        attemptAt = new Date(NOW.getTime() + attempt * 60_000);
        const [held] = await claim(organizationId, attemptAt);
        if (held === undefined) {
          break;
        }
        outcomes.push(
          await drainClaimedSessionAllocationRecompute(held, undefined, {
            ownBudget: true,
            now: () => attemptAt.getTime(),
          })
        );
      }

      expect(outcomes).toEqual([
        ...Array.from(
          { length: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS - 1 },
          () => SessionAllocationRecomputeOutcome.StaleClaim
        ),
        SessionAllocationRecomputeOutcome.Abandoned,
      ]);

      expect((await readRequest(first.agentSessionId))?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.Abandoned
      );
    });

    /**
     * ISS-14098 AC3: the ISS-13747 park survives a re-enqueue, and survives
     * the abandonment of the attempt that was in flight when it landed. The
     * kept request is reported as parked, not as a fence (marisolashgrove, #9854
     * review).
     *
     * ISS-14393: the same holds for `ambiguous_source`, which a sibling's
     * expansion parks over a claim it does not hold; relabelling it `abandoned`
     * would lose why it waits. `abandoned` and `not_reconciled` are not here:
     * the re-enqueue releases them, so the late abandon settles stale.
     */
    it.each([
      SessionAllocationRecomputeErrorCode.StatementTimeout,
      SessionAllocationRecomputeErrorCode.AmbiguousSource,
    ])(
      "keeps a session parked as %s during its last attempt parked, though a write re-enqueued it and the attempt was abandoned",
      async (parkedAs) => {
        const { organizationId, first } = await twoSessions();
        await enqueue(organizationId, [first.agentSessionId]);
        await withDb((db) =>
          db.sessionAllocationRecomputeRequest.update({
            where: { sessionArtifactId: first.agentSessionId },
            data: { attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS - 1 },
          })
        );
        const [held] = await claim(organizationId);
        expect(held.attempts).toBe(SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS);
        vi.mocked(persistSessionAllocationProjection).mockImplementation(
          async () => {
            await parkMidAttempt(
              parkedAs,
              organizationId,
              first.agentSessionId,
              new Date(NOW.getTime() + 1000)
            );
            await enqueue(organizationId, [first.agentSessionId], {
              at: new Date(NOW.getTime() + 2000),
            });
            return { stored: false, skip: AllocationProjectionSkip.Failed };
          }
        );

        expect(await drainClaimedSessionAllocationRecompute(held)).toBe(
          SessionAllocationRecomputeOutcome.Parked
        );

        const record = await readRequest(first.agentSessionId);
        expect(record?.lastErrorCode).toBe(parkedAs);
        expect(record?.attempts).toBe(
          SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS
        );
        expect(await claim(organizationId, afterLease(NOW))).toEqual([]);
      }
    );

    it("gives back the attempt of a claim a write fenced while its recompute succeeded", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const [held] = await claim(organizationId);
      vi.mocked(persistSessionAllocationProjection).mockImplementation(
        async () => {
          await enqueue(organizationId, [first.agentSessionId], {
            at: new Date(NOW.getTime() + 1000),
          });
          return STORED;
        }
      );

      expect(
        await drainClaimedSessionAllocationRecompute(
          held,
          undefined,
          FENCED_BUDGET
        )
      ).toBe(SessionAllocationRecomputeOutcome.StaleClaim);
      const settled = await readRequest(first.agentSessionId);
      expect(settled?.attempts).toBe(0);
      expect(settled?.nextAttemptAt).toEqual(SETTLED_AT);
    });

    it("gives back the attempt of a claim a write fenced while its gate read went unanswered", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const [held] = await claim(organizationId);
      await enqueue(organizationId, [first.agentSessionId], {
        at: new Date(NOW.getTime() + 1000),
      });

      expect(
        await rescheduleSessionAllocationRecompute(
          held,
          SessionAllocationRecomputeErrorCode.GateUnavailable,
          SETTLED_AT
        )
      ).toBe(SessionAllocationRecomputeSettlement.StaleClaim);
      const rescheduled = await readRequest(first.agentSessionId);
      expect(rescheduled?.attempts).toBe(0);

      expect(rescheduled?.nextAttemptAt).toEqual(SETTLED_AT);
    });

    it("keeps the attempt of a claim a write fenced while its recompute failed", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const [held] = await claim(organizationId);
      vi.mocked(persistSessionAllocationProjection).mockImplementation(
        async () => {
          await enqueue(organizationId, [first.agentSessionId], {
            at: new Date(NOW.getTime() + 1000),
          });
          return FAILED;
        }
      );

      expect(
        await drainClaimedSessionAllocationRecompute(
          held,
          undefined,
          FENCED_BUDGET
        )
      ).toBe(SessionAllocationRecomputeOutcome.StaleClaim);
      const failed = await readRequest(first.agentSessionId);
      expect(failed?.attempts).toBe(1);

      expect(failed?.nextAttemptAt).toEqual(SETTLED_AT);

      expect(failed?.lastErrorCode).toBeNull();
    });

    it("reschedules a session's first failure after fenced successes with a first failure's backoff", async () => {
      const { organizationId, first } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const fencedSuccesses = SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS;
      let attemptAt = NOW;
      let fenced = 0;
      vi.mocked(persistSessionAllocationProjection).mockImplementation(
        async () => {
          if (fenced === fencedSuccesses) {
            return FAILED;
          }
          fenced += 1;
          await enqueue(organizationId, [first.agentSessionId], {
            at: new Date(attemptAt.getTime() + 1000),
          });
          return STORED;
        }
      );

      const outcomes: SessionAllocationRecomputeOutcome[] = [];
      for (let attempt = 0; attempt <= fencedSuccesses; attempt += 1) {
        attemptAt = new Date(NOW.getTime() + attempt * 60_000);
        const [held] = await claim(organizationId, attemptAt);
        outcomes.push(
          await drainClaimedSessionAllocationRecompute(held, undefined, {
            ownBudget: true,

            now: () => NOW.getTime(),
          })
        );
      }

      expect(outcomes).toEqual([
        ...Array.from(
          { length: fencedSuccesses },
          () => SessionAllocationRecomputeOutcome.StaleClaim
        ),
        SessionAllocationRecomputeOutcome.Rescheduled,
      ]);
      const record = await readRequest(first.agentSessionId);
      expect(record?.attempts).toBe(1);
      expect(record?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.ProjectionFailed
      );
      expect(
        (record?.nextAttemptAt.getTime() ?? 0) -
          (record?.updatedAt.getTime() ?? 0)
      ).toBe(sessionAllocationRecomputeBackoffMs(1));
    });
  }
);

async function parkMidAttempt(
  parkedAs:
    | typeof SessionAllocationRecomputeErrorCode.StatementTimeout
    | typeof SessionAllocationRecomputeErrorCode.AmbiguousSource,
  organizationId: string,
  agentSessionId: string,
  at: Date
): Promise<void> {
  const input = {
    observedGenerations: await readSessionAllocationRecomputeGenerations([
      agentSessionId,
    ]),
    organizationId,
    sessionIds: [agentSessionId],
  };
  if (parkedAs === SessionAllocationRecomputeErrorCode.StatementTimeout) {
    await parkTimedOutSessionAllocationRecomputes(input, at);
    return;
  }
  await parkAmbiguousSourceSessionAllocationRecomputes(input, at);
}

const RELEASED_AT = new Date(NOW.getTime() + 1000);
const CLAIMED_AT = new Date(NOW.getTime() + 2000);

async function releasedParkBehindBacklog(): Promise<
  RecomputeQueueSessions & { released: string[] }
> {
  const sessions = await twoSessions();
  const { organizationId, first, second } = sessions;
  await enqueue(organizationId, [first.agentSessionId]);
  const [held] = await claim(organizationId);
  await rescheduleSessionAllocationRecompute(
    held,
    SessionAllocationRecomputeErrorCode.StatementTimeout,
    NOW
  );
  await enqueue(organizationId, [second.agentSessionId]);
  const released = await releaseParkedSessionAllocationRecomputes(
    { limit: 1, organizationId },
    RELEASED_AT
  );
  return { ...sessions, released };
}
