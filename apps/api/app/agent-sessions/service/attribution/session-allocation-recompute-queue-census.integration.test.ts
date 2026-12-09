import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { ownedUsageOrganization } from "@/__tests__/support/agent-sessions/attribution/owned-usage.test-fixtures";
import {
  createRecomputeQueueHarness,
  RECOMPUTE_QUEUE_NOW as NOW,
  RECOMPUTE_QUEUE_STARTED_AT as STARTED_AT,
} from "@/__tests__/support/agent-sessions/attribution/recompute-queue.test-harness";
import { createTestSessionDetail } from "@/__tests__/utils/db-helpers";
import {
  countParkedSessionAllocationRecomputes,
  parkAmbiguousSourceSessionAllocationRecomputes,
  parkTimedOutSessionAllocationRecomputes,
  readSessionAllocationQueueCensus,
} from "./session-allocation-recompute-queue";

const CLAIMABLE_ONLY_QUEUE_SIZE = 25;

const { tracker, twoSessions, enqueue } = createRecomputeQueueHarness();

describe.skipIf(!keys().DATABASE_URL)(
  "session allocation recompute queue census",
  () => {
    afterEach(async () => {
      await tracker.cleanup();
    });

    it("counts both queue populations per organization, with the totals exact past the breakdown's limit", async () => {
      const WIDE = { limit: 100 };
      const before = await readSessionAllocationQueueCensus(WIDE);
      const busy = await twoSessions();
      const quiet = await twoSessions();

      const third = await twoSessions();
      await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId: busy.organizationId,
          sessionIds: [busy.first.agentSessionId, busy.second.agentSessionId],
        },
        NOW
      );
      await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId: quiet.organizationId,
          sessionIds: [quiet.first.agentSessionId],
        },
        NOW
      );
      await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId: third.organizationId,
          sessionIds: [third.first.agentSessionId],
        },
        NOW
      );

      await enqueue(quiet.organizationId, [quiet.second.agentSessionId]);

      const after = await readSessionAllocationQueueCensus(WIDE);

      expect(after.parked - before.parked).toBe(4);
      expect(after.claimable - before.claimable).toBe(1);
      expect(
        after.parkedOrganizationCount - before.parkedOrganizationCount
      ).toBe(3);
      expect(
        after.claimableOrganizationCount - before.claimableOrganizationCount
      ).toBe(1);

      expect(censusFor(after.organizations, busy.organizationId)).toEqual({
        claimable: 0,
        parked: 2,
      });
      expect(censusFor(after.organizations, quiet.organizationId)).toEqual({
        claimable: 1,
        parked: 1,
      });

      const narrow = await readSessionAllocationQueueCensus({ limit: 1 });
      expect(narrow.organizations.length).toBeLessThanOrEqual(2);
      expect(narrow.parked).toBe(after.parked);
      expect(narrow.claimable).toBe(after.claimable);
      expect(narrow.parkedOrganizationCount).toBe(
        after.parkedOrganizationCount
      );
      expect(narrow.claimableOrganizationCount).toBe(
        after.claimableOrganizationCount
      );
    });

    /**
     * The split the retry route branches on: `releasable` is what
     * `releaseParkedSessionAllocationRecomputes` can return to the queue, and
     * everything else parked waits for a human or an enqueue. Read as deltas,
     * like the cases above, because this census is fleet-wide.
     */
    it("splits the parked population into what a schedule releases and what waits for a human", async () => {
      const before = await countParkedSessionAllocationRecomputes();
      const timedOut = await twoSessions();
      const ambiguous = await twoSessions();
      await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId: timedOut.organizationId,
          sessionIds: [timedOut.first.agentSessionId],
        },
        NOW
      );
      await parkAmbiguousSourceSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId: ambiguous.organizationId,
          sessionIds: [
            ambiguous.first.agentSessionId,
            ambiguous.second.agentSessionId,
          ],
        },
        NOW
      );

      const after = await countParkedSessionAllocationRecomputes();

      expect(after.total - before.total).toBe(3);
      // Only the timeout is releasable: retrying a deterministic tie reads the
      // same two `started_at` values and refuses again.
      expect(after.releasable - before.releasable).toBe(1);
      expect(after.awaitingHuman - before.awaitingHuman).toBe(2);
      // The halves ACCOUNT for the total, which is what the retry route reads
      // as healthy; a park reason counted by neither would open a silent gap.
      expect(after.releasable + after.awaitingHuman).toBe(after.total);
    });

    it("ranks each population on its own, so a claimable-only organization cannot cut a parked one", async () => {
      const before = await readSessionAllocationQueueCensus({ limit: 1 });
      const parkedOnly = await twoSessions();
      await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId: parkedOnly.organizationId,
          sessionIds: [
            parkedOnly.first.agentSessionId,
            parkedOnly.second.agentSessionId,
          ],
        },
        NOW
      );
      const claimableOnly = await ownedUsageOrganization(tracker);
      const claimableSessionIds: string[] = [];
      for (let index = 0; index < CLAIMABLE_ONLY_QUEUE_SIZE; index += 1) {
        claimableSessionIds.push(
          await createTestSessionDetail({
            organizationId: claimableOnly.id,
            userId: claimableOnly.userId,
            label: `claimable-only-${index}`,
            sessionTimestamp: STARTED_AT,
          })
        );
      }
      await enqueue(claimableOnly.id, claimableSessionIds);

      const after = await readSessionAllocationQueueCensus({ limit: 1 });

      expect(
        after.parkedOrganizationCount - before.parkedOrganizationCount
      ).toBe(1);
      expect(
        after.claimableOrganizationCount - before.claimableOrganizationCount
      ).toBe(1);

      const ranked = await readSessionAllocationQueueCensus({
        limit: after.parkedOrganizationCount,
      });
      expect(
        censusFor(ranked.organizations, parkedOnly.organizationId)
      ).toEqual({ claimable: 0, parked: 2 });
    });
  }
);

function censusFor(
  organizations: readonly {
    organizationId: string;
    claimable: number;
    parked: number;
  }[],
  organizationId: string
): { claimable: number; parked: number } | undefined {
  const entry = organizations.find(
    (row) => row.organizationId === organizationId
  );
  return entry && { claimable: entry.claimable, parked: entry.parked };
}
