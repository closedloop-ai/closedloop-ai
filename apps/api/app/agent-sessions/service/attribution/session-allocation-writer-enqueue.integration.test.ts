import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createRecomputeQueueHarness,
  RECOMPUTE_QUEUE_NOW as NOW,
  readRecomputeRequest,
  recomputeRequestCount,
} from "@/__tests__/support/agent-sessions/attribution/recompute-queue.test-harness";
import {
  enqueueAllocationInvalidationsOnce,
  recordSessionAllocationInvalidation,
  withSessionAllocationInvalidation,
} from "./allocation-invalidation-sink";
import { registerSessionAllocationInvalidationEnqueuer } from "./invalidate-session-allocations";
import {
  abandonSessionAllocationRecompute,
  claimDueSessionAllocationRecomputes,
  countClaimableSessionAllocationRecomputes,
  parkAmbiguousSourceSessionAllocationRecomputes,
  parkTimedOutSessionAllocationRecomputes,
  readSessionAllocationRecomputeGenerations,
  rescheduleSessionAllocationRecompute,
  SESSION_ALLOCATION_RECOMPUTE_CLAIM_LEASE_MS,
  SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS,
  type SessionAllocationRecomputeClaim,
  SessionAllocationRecomputeErrorCode,
  SessionAllocationRecomputeSettlement,
  sessionAllocationRecomputeBackoffMs,
  settleSessionAllocationRecompute,
} from "./session-allocation-recompute-queue";

const { tracker, twoSessions, enqueue } = createRecomputeQueueHarness();

describe.skipIf(!keys().DATABASE_URL)(
  "a writer's allocation enqueue against the queue",
  () => {
    afterEach(async () => {
      await tracker.cleanup();
    });

    it("leaves a session pending when a later writer of the same scope names it without the marker", async () => {
      registerSessionAllocationInvalidationEnqueuer();
      const { organizationId, first } = await twoSessions();

      await withSessionAllocationInvalidation(async () => {
        await recordSessionAllocationInvalidation({
          organizationId,
          sessionIds: [first.agentSessionId],
          implementationPendingSessionIds: [first.agentSessionId],
        });
        await recordSessionAllocationInvalidation({
          organizationId,
          sessionIds: [first.agentSessionId],
        });
      });

      const request = await readRecomputeRequest(first.agentSessionId);
      expect(request?.implementationPending).toBe(true);
    });

    it("keeps the backoff a newer claim scheduled when an older fenced claim settles late", async () => {
      const { organizationId, first } = await twoSessions();
      const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);
      await enqueue(organizationId, [first.agentSessionId]);
      const older = await claimDueSessionAllocationRecomputes(1, {
        organizationId,
        now: at(1),
      });

      await enqueue(organizationId, [first.agentSessionId], { at: at(2) });
      const newer = await claimDueSessionAllocationRecomputes(1, {
        organizationId,
        now: at(3),
      });
      const [olderClaim] = older.claims;
      const [newerClaim] = newer.claims;
      if (!(olderClaim && newerClaim)) {
        throw new Error("both drains should have claimed the request");
      }
      await rescheduleSessionAllocationRecompute(
        newerClaim,
        SessionAllocationRecomputeErrorCode.ProjectionFailed,
        at(4)
      );

      await settleSessionAllocationRecompute(olderClaim, at(5));

      const request = await readRecomputeRequest(first.agentSessionId);
      expect(request?.nextAttemptAt).toEqual(
        new Date(
          at(4).getTime() +
            sessionAllocationRecomputeBackoffMs(newerClaim.attempts)
        )
      );
    });

    /**
     * Operator ruling, Cosimo Corrigan, 2026-12-02: "Restore the enqueue release
     * for abandoned and not_reconciled".
     */
    it.each([
      SessionAllocationRecomputeErrorCode.Abandoned,
      SessionAllocationRecomputeErrorCode.NotReconciled,
    ])(
      "reopens a %s request to the claim on enqueue and leaves a timeout park parked",
      async (parkedAs) => {
        const { organizationId, first, second } = await twoSessions();
        const dead = await parkAtAttemptLimit(
          organizationId,
          first.agentSessionId,
          parkedAs
        );
        await parkTimedOutSessionAllocationRecomputes(
          {
            observedGenerations: new Map(),
            organizationId,
            sessionIds: [second.agentSessionId],
          },
          NOW
        );
        const timedOut = await readRecomputeRequest(second.agentSessionId);

        await enqueue(
          organizationId,
          [first.agentSessionId, second.agentSessionId],
          { at: REVIVED_AT }
        );

        const revived = await readRecomputeRequest(first.agentSessionId);
        expect(revived?.lastErrorCode).toBeNull();
        expect(revived?.attempts).toBe(0);
        expect(revived?.nextAttemptAt).toEqual(REVIVED_AT);
        expect(revived?.requestId).not.toBe(dead.requestId);
        const stillParked = await readRecomputeRequest(second.agentSessionId);
        expect(stillParked?.lastErrorCode).toBe(
          SessionAllocationRecomputeErrorCode.StatementTimeout
        );
        expect(stillParked?.requestId).toBe(timedOut?.requestId);
        expect(stillParked?.nextAttemptAt).toEqual(timedOut?.nextAttemptAt);
        expect(
          await countClaimableSessionAllocationRecomputes({
            organizationId,
            now: REVIVED_AT,
          })
        ).toBe(1);
        const { claims } = await claimDueSessionAllocationRecomputes(10, {
          organizationId,
          now: REVIVED_AT,
        });
        expect(
          claims.map((claim) => [claim.agentSessionId, claim.attempts])
        ).toEqual([[first.agentSessionId, 1]]);
      }
    );

    /**
     * Operator ruling, Cosimo Corrigan, 2026-12-01: "There is no reason to
     * release the AmbiguousSource rows because they will never recover." The
     * timeout park waits for the retry route instead.
     */
    it("leaves an ambiguous_source and a timeout park parked on enqueue", async () => {
      const { organizationId, first, second } = await twoSessions();
      await parkAmbiguousSourceSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId,
          sessionIds: [first.agentSessionId],
        },
        NOW
      );
      await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId,
          sessionIds: [second.agentSessionId],
        },
        NOW
      );
      const ambiguousBefore = await readRecomputeRequest(first.agentSessionId);
      const timedOutBefore = await readRecomputeRequest(second.agentSessionId);

      await enqueue(
        organizationId,
        [first.agentSessionId, second.agentSessionId],
        { at: REVIVED_AT }
      );

      for (const [sessionId, before, parkedAs] of [
        [
          first.agentSessionId,
          ambiguousBefore,
          SessionAllocationRecomputeErrorCode.AmbiguousSource,
        ],
        [
          second.agentSessionId,
          timedOutBefore,
          SessionAllocationRecomputeErrorCode.StatementTimeout,
        ],
      ] as const) {
        const after = await readRecomputeRequest(sessionId);
        expect(after?.lastErrorCode).toBe(parkedAs);
        expect(after?.requestId).toBe(before?.requestId);
        expect(after?.nextAttemptAt).toEqual(before?.nextAttemptAt);
      }
      expect(
        await countClaimableSessionAllocationRecomputes({
          organizationId,
          now: REVIVED_AT,
        })
      ).toBe(0);
    });

    /**
     * The sibling park fences on the generation the drain read before
     * projecting, not on `updated_at`: the enqueue stamps that when called,
     * so a writer whose transaction committed after the read could carry an
     * earlier stamp and have its invalidation parked over for good (tamsinb,
     * #10298). The untouched session is the control that parks.
     */
    it.each([
      { label: "had a request", queuedBeforeRead: true },
      { label: "had none", queuedBeforeRead: false },
    ])(
      "declines a sibling park over a request a writer made after the read, when the session $label",
      async ({ queuedBeforeRead }) => {
        const { organizationId, first, second } = await twoSessions();
        const sessionIds = [first.agentSessionId, second.agentSessionId];
        if (queuedBeforeRead) {
          await enqueue(organizationId, sessionIds);
        }
        const observedGenerations =
          await readSessionAllocationRecomputeGenerations(sessionIds);
        await enqueue(organizationId, [first.agentSessionId], {
          at: new Date(NOW.getTime() - 60_000),
        });

        const parked = await parkAmbiguousSourceSessionAllocationRecomputes(
          { observedGenerations, organizationId, sessionIds },
          NOW
        );

        expect(parked).toBe(1);
        expect(
          (await readRecomputeRequest(first.agentSessionId))?.lastErrorCode
        ).toBeNull();
        expect(
          (await readRecomputeRequest(second.agentSessionId))?.lastErrorCode
        ).toBe(SessionAllocationRecomputeErrorCode.AmbiguousSource);
      }
    );

    it.each([
      SessionAllocationRecomputeErrorCode.Abandoned,
      SessionAllocationRecomputeErrorCode.NotReconciled,
    ])(
      "reopens a %s request when a writer's transaction names the session",
      async (parkedAs) => {
        registerSessionAllocationInvalidationEnqueuer();
        const { organizationId, first } = await twoSessions();
        await parkAtAttemptLimit(
          organizationId,
          first.agentSessionId,
          parkedAs
        );

        await withSessionAllocationInvalidation(() =>
          recordSessionAllocationInvalidation({
            organizationId,
            sessionIds: [first.agentSessionId],
          })
        );

        const revived = await readRecomputeRequest(first.agentSessionId);
        expect(revived?.lastErrorCode).toBeNull();
        expect(revived?.attempts).toBe(0);
      }
    );

    it.each([
      SessionAllocationRecomputeErrorCode.Abandoned,
      SessionAllocationRecomputeErrorCode.NotReconciled,
    ])(
      "does not let a drain still holding the %s request park the one an enqueue replaced it with",
      async (parkedAs) => {
        const { organizationId, first } = await twoSessions();
        const dead = await parkAtAttemptLimit(
          organizationId,
          first.agentSessionId,
          parkedAs
        );
        await enqueue(organizationId, [first.agentSessionId], {
          at: REVIVED_AT,
        });

        expect(await abandonSessionAllocationRecompute(dead, REVIVED_AT)).toBe(
          SessionAllocationRecomputeSettlement.StaleClaim
        );

        const revived = await readRecomputeRequest(first.agentSessionId);
        expect(revived?.lastErrorCode).toBeNull();
      }
    );

    it("commits two transactions that name each other's sessions in opposite orders", async () => {
      registerSessionAllocationInvalidationEnqueuer();
      const { organizationId, first, second } = await twoSessions();
      const bothNamedTheirOwn = meetingOf(2);
      const writerTransaction = (own: string, rival: string) =>
        withSessionAllocationInvalidation(() =>
          withDb.tx(
            () =>
              enqueueAllocationInvalidationsOnce(async () => {
                await recordSessionAllocationInvalidation({
                  organizationId,
                  sessionIds: [own],
                });
                await bothNamedTheirOwn.arrive();
                await recordSessionAllocationInvalidation({
                  organizationId,
                  sessionIds: [own, rival],
                });
              }),
            { timeout: 20_000 }
          )
        );

      const settled = await Promise.allSettled([
        writerTransaction(first.agentSessionId, second.agentSessionId),
        writerTransaction(second.agentSessionId, first.agentSessionId),
      ]);

      expect(
        settled.flatMap((result) =>
          result.status === "rejected" ? [String(result.reason)] : []
        )
      ).toEqual([]);
      expect(await recomputeRequestCount(organizationId)).toBe(2);
    });
  }
);

const ABANDONED_AT = new Date(
  NOW.getTime() + SESSION_ALLOCATION_RECOMPUTE_CLAIM_LEASE_MS + 1
);
const REVIVED_AT = new Date(ABANDONED_AT.getTime() + 60_000);

/**
 * Parks the session's request as abandoned the way the claim does, and returns
 * the claim it abandoned. `not_reconciled` is relabelled directly: the drain
 * parks it on a refusal, which needs a projection this suite does not run.
 */
async function parkAtAttemptLimit(
  organizationId: string,
  agentSessionId: string,
  parkedAs: SessionAllocationRecomputeErrorCode
): Promise<SessionAllocationRecomputeClaim> {
  await enqueue(organizationId, [agentSessionId]);
  await claimDueSessionAllocationRecomputes(1, { organizationId, now: NOW });
  await withDb((db) =>
    db.sessionAllocationRecomputeRequest.update({
      where: { sessionArtifactId: agentSessionId },
      data: { attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS },
    })
  );
  const { abandoned } = await claimDueSessionAllocationRecomputes(1, {
    organizationId,
    now: ABANDONED_AT,
  });
  const [dead] = abandoned;
  if (dead?.agentSessionId !== agentSessionId) {
    throw new Error("the claim should have abandoned the request");
  }
  if (parkedAs !== SessionAllocationRecomputeErrorCode.Abandoned) {
    await withDb((db) =>
      db.sessionAllocationRecomputeRequest.update({
        where: { sessionArtifactId: agentSessionId },
        data: { lastErrorCode: parkedAs },
      })
    );
  }
  return dead;
}

function meetingOf(size: number): { arrive: () => Promise<void> } {
  let arrived = 0;
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    arrive: () => {
      arrived += 1;
      if (arrived >= size) {
        open();
      }
      return opened;
    },
  };
}
