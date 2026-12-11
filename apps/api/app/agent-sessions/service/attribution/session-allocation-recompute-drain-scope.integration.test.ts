import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readStoredAllocation } from "@/__tests__/support/agent-sessions/attribution/allocation-ingest.test-fixtures";
import {
  createRecomputeQueueHarness,
  RECOMPUTE_QUEUE_NOW as NOW,
  readRecomputeRequest,
} from "@/__tests__/support/agent-sessions/attribution/recompute-queue.test-harness";
import {
  drainDueSessionAllocationRecomputes,
  SessionAllocationRecomputeOutcome,
} from "./session-allocation-recompute-drain";
import {
  claimDueSessionAllocationRecomputes,
  releaseParkedSessionAllocationRecomputes,
  rescheduleSessionAllocationRecompute,
  SessionAllocationRecomputeErrorCode,
} from "./session-allocation-recompute-queue";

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

const PER_SESSION_BUDGET_MS = 240_000;
const RELEASED_AT = new Date(NOW.getTime() + 1000);
const { tracker, twoSessions, enqueue } = createRecomputeQueueHarness();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-15160 drain scoped to the sessions a release unparked",
  () => {
    afterEach(async () => {
      await tracker.cleanup();
    });

    it("recomputes the unparked session and leaves an unrelated due request unclaimed", async () => {
      const { organizationId, first, second } = await twoSessions();
      await enqueue(organizationId, [first.agentSessionId]);
      const {
        claims: [held],
      } = await claimDueSessionAllocationRecomputes(10, {
        now: NOW,
        organizationId,
      });
      await rescheduleSessionAllocationRecompute(
        held,
        SessionAllocationRecomputeErrorCode.StatementTimeout,
        NOW
      );
      await enqueue(organizationId, [second.agentSessionId]);
      const unparked = await releaseParkedSessionAllocationRecomputes(
        { limit: 1, organizationId },
        RELEASED_AT
      );
      expect(unparked).toEqual([first.agentSessionId]);

      const summary = await drainDueSessionAllocationRecomputes({
        deadline: Number.POSITIVE_INFINITY,
        organizationId,
        perSessionBudgetMs: PER_SESSION_BUDGET_MS,
        sessionIds: unparked,
      });

      expect(summary[SessionAllocationRecomputeOutcome.Recomputed]).toBe(1);
      expect((await readStoredAllocation(first))?.measuredTokens).toBe(10n);
      expect(await readRecomputeRequest(first.agentSessionId)).toBeNull();
      expect(await readStoredAllocation(second)).toBeNull();
      const pending = await readRecomputeRequest(second.agentSessionId);
      expect(pending).not.toBeNull();
      expect(pending?.claimedAt).toBeNull();
      expect(pending?.attempts).toBe(0);
    });
  }
);
