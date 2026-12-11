import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readStoredAllocation } from "@/__tests__/support/agent-sessions/attribution/allocation-ingest.test-fixtures";
import {
  asCopiesOfOneSession,
  type OwnedUsageSession,
  ownedUsageOrganization,
  sessionWithUsage,
} from "@/__tests__/support/agent-sessions/attribution/owned-usage.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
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
  enqueueSessionAllocationRecomputes,
  SessionAllocationRecomputeErrorCode,
} from "./session-allocation-recompute-queue";
import { SessionAllocationTimeoutPhase } from "./session-allocation-sql";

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

const STARTED_AT = new Date("2026-11-13T09:00:00.000Z");
const MARKED_COPIES = 5;
const FAILED: AllocationProjectionOutcome = {
  stored: false,
  skip: AllocationProjectionSkip.Failed,
};
const STATEMENT_CANCELLED: AllocationProjectionOutcome = {
  stored: false,
  skip: AllocationProjectionSkip.Failed,
  timedOut: true,
  timeoutPhase: SessionAllocationTimeoutPhase.Statement,
};
const tracker = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14145 recompute a deferred sibling alone",
  () => {
    afterEach(async () => {
      vi.mocked(persistSessionAllocationProjection).mockReset();
      await tracker.cleanup();
    });

    it("projects only the marked session, though it has identity-sharing siblings (AC-1)", async () => {
      const { organizationId, named, siblings } = await copiesOfOneSession(3);
      await enqueue(organizationId, [named], { alone: true });

      const summary = await drainAll(organizationId);

      expect(summary[SessionAllocationRecomputeOutcome.Recomputed]).toBe(1);
      expect(projectedSessionIds()).toEqual([named.agentSessionId]);
      expect(await readStoredAllocation(named)).not.toBeNull();
      for (const sibling of siblings) {
        expect(await readStoredAllocation(sibling)).toBeNull();
      }
      expect(await queuedSessionIds(organizationId)).toEqual([]);
    });

    it("drains a group of marked copies to an empty queue, one session per claim", async () => {
      const { organizationId, sessions } =
        await copiesOfOneSession(MARKED_COPIES);
      await enqueue(organizationId, sessions, { alone: true });

      const summary = await drainAll(organizationId);

      expect(summary.stoppedBy).toBe(SessionAllocationDrainStop.QueueEmpty);
      expect(summary[SessionAllocationRecomputeOutcome.Recomputed]).toBe(
        MARKED_COPIES
      );
      expect(projectedSessionIds().sort()).toEqual(idsOf(sessions).sort());
      for (const session of sessions) {
        expect(await readStoredAllocation(session)).not.toBeNull();
      }
      expect(await queuedSessionIds(organizationId)).toEqual([]);
    });

    it("keeps a writer's queued request expanding when a deferred sibling's enqueue lands on it", async () => {
      const { organizationId, named } = await copiesOfOneSession(2);
      await enqueue(organizationId, [named]);

      await enqueue(organizationId, [named], { alone: true });

      expect((await readRequest(named))?.recomputeAlone).toBe(false);
      expect(await claimedAlone(organizationId)).toEqual([
        { agentSessionId: named.agentSessionId, alone: false },
      ]);
    });

    it("clears the marker when a writer's enqueue lands on a deferred sibling's request", async () => {
      const { organizationId, named } = await copiesOfOneSession(2);
      await enqueue(organizationId, [named], { alone: true });
      expect((await readRequest(named))?.recomputeAlone).toBe(true);

      await enqueue(organizationId, [named]);

      expect((await readRequest(named))?.recomputeAlone).toBe(false);
      expect(await claimedAlone(organizationId)).toEqual([
        { agentSessionId: named.agentSessionId, alone: false },
      ]);
    });

    it("parks a marked session whose statement cannot start in time, keeping its stored projection", async () => {
      const { organizationId, named, siblings } = await copiesOfOneSession(2);
      await enqueue(organizationId, [named], { alone: true });
      await drainAll(organizationId);
      const stored = await readStoredAllocation(named);
      expect(stored).not.toBeNull();
      await enqueue(organizationId, [named], { alone: true });
      const [claim] = (
        await claimDueSessionAllocationRecomputes(1, { organizationId })
      ).claims;
      if (!claim) {
        throw new Error("the marked session's request was not claimed");
      }

      const outcome = await drainClaimedSessionAllocationRecompute(
        claim,
        () => false,
        { ownBudget: true, statementDeadline: Date.now() - 1000 }
      );

      expect(outcome).toBe(SessionAllocationRecomputeOutcome.Rescheduled);
      const parked = await readRequest(named);
      expect(parked?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.StatementTimeout
      );
      expect(parked?.lastTimeoutPhase).toBe(
        SessionAllocationTimeoutPhase.BeforeStatement
      );
      expect(await readStoredAllocation(named)).toEqual(stored);
      for (const sibling of siblings) {
        expect(await readStoredAllocation(sibling)).toBeNull();
      }
    });

    it("records the statement phase when the allocation statement is the one cancelled (AC-3)", async () => {
      const { organizationId, named } = await copiesOfOneSession(2);
      await enqueue(organizationId, [named], { alone: true });
      vi.mocked(persistSessionAllocationProjection).mockResolvedValueOnce(
        STATEMENT_CANCELLED
      );
      const [claim] = (
        await claimDueSessionAllocationRecomputes(1, { organizationId })
      ).claims;
      if (!claim) {
        throw new Error("the marked session's request was not claimed");
      }

      const outcome = await drainClaimedSessionAllocationRecompute(
        claim,
        () => false,
        {
          ownBudget: true,
          statementDeadline: Date.now() + PER_SESSION_BUDGET_MS,
        }
      );

      expect(outcome).toBe(SessionAllocationRecomputeOutcome.Rescheduled);
      const parked = await readRequest(named);
      expect(parked?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.StatementTimeout
      );
      expect(parked?.lastTimeoutPhase).toBe(
        SessionAllocationTimeoutPhase.Statement
      );
    });

    it("reschedules a marked session whose projection faulted, still marked", async () => {
      const { organizationId, named } = await copiesOfOneSession(2);
      await enqueue(organizationId, [named], { alone: true });
      vi.mocked(persistSessionAllocationProjection).mockResolvedValueOnce(
        FAILED
      );

      const summary = await drainAll(organizationId);

      expect(summary[SessionAllocationRecomputeOutcome.Rescheduled]).toBe(1);
      expect(projectedSessionIds()).toEqual([named.agentSessionId]);
      const request = await readRequest(named);
      expect(request?.lastErrorCode).toBe(
        SessionAllocationRecomputeErrorCode.ProjectionFailed
      );
      expect(request?.recomputeAlone).toBe(true);
    });
  }
);

async function copiesOfOneSession(count: number): Promise<{
  organizationId: string;
  named: OwnedUsageSession;
  siblings: OwnedUsageSession[];
  sessions: OwnedUsageSession[];
}> {
  const org = await ownedUsageOrganization(tracker);
  const sessions: OwnedUsageSession[] = [];
  for (let index = 0; index < count; index += 1) {
    sessions.push(
      await sessionWithUsage(org, `iss14145-copy-${index}`, STARTED_AT, [
        { uuid: `iss14145-own-${index}`, input: 10n },
      ])
    );
  }
  await asCopiesOfOneSession(sessions);
  const [named, ...siblings] = sessions;
  if (!named) {
    throw new Error("no session was created");
  }
  return { organizationId: org.id, named, siblings, sessions };
}

function idsOf(sessions: readonly OwnedUsageSession[]): string[] {
  return sessions.map((session) => session.agentSessionId);
}

function enqueue(
  organizationId: string,
  sessions: readonly OwnedUsageSession[],
  options: { alone?: boolean } = {}
) {
  return enqueueSessionAllocationRecomputes({
    organizationId,
    sessionIds: idsOf(sessions),
    implementationPendingSessionIds: new Set(),
    ...options,
  });
}

function drainAll(organizationId: string) {
  return drainDueSessionAllocationRecomputes({
    deadline: Number.POSITIVE_INFINITY,
    organizationId,
    perSessionBudgetMs: PER_SESSION_BUDGET_MS,
  });
}

async function claimedAlone(organizationId: string) {
  const { claims } = await claimDueSessionAllocationRecomputes(10, {
    organizationId,
  });
  return claims.map(({ agentSessionId, alone }) => ({ agentSessionId, alone }));
}

function readRequest(session: OwnedUsageSession) {
  return withDb((db) =>
    db.sessionAllocationRecomputeRequest.findUnique({
      where: { sessionArtifactId: session.agentSessionId },
    })
  );
}

async function queuedSessionIds(organizationId: string): Promise<string[]> {
  const rows = await withDb((db) =>
    db.sessionAllocationRecomputeRequest.findMany({
      where: { organizationId },
      select: { sessionArtifactId: true },
    })
  );
  return rows.map((row) => row.sessionArtifactId);
}

function projectedSessionIds(): string[] {
  return vi
    .mocked(persistSessionAllocationProjection)
    .mock.calls.map(([input]) => input.agentSessionId);
}
