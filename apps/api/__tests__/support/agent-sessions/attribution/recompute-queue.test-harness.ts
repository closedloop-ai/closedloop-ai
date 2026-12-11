import { withDb } from "@repo/database";
import {
  type OwnedUsageSession,
  ownedUsageOrganization,
  sessionWithUsage,
} from "@/__tests__/support/agent-sessions/attribution/owned-usage.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { enqueueSessionAllocationRecomputes } from "@/app/agent-sessions/service/attribution/session-allocation-recompute-queue";

export const RECOMPUTE_QUEUE_STARTED_AT = new Date("2026-11-03T09:00:00.000Z");
export const RECOMPUTE_QUEUE_NOW = new Date("2026-11-03T16:00:00.000Z");

export type RecomputeQueueSessions = {
  organizationId: string;
  first: OwnedUsageSession;
  second: OwnedUsageSession;
};

export function createRecomputeQueueHarness() {
  const tracker = createCommittedTestOrganizationTracker();

  async function twoSessions(): Promise<RecomputeQueueSessions> {
    const org = await ownedUsageOrganization(tracker);
    const first = await sessionWithUsage(
      org,
      "first",
      RECOMPUTE_QUEUE_STARTED_AT,
      [{ uuid: "iss13664-first", input: 10n }]
    );
    const second = await sessionWithUsage(
      org,
      "second",
      RECOMPUTE_QUEUE_STARTED_AT,
      [{ uuid: "iss13664-second", input: 20n }]
    );
    return { organizationId: org.id, first, second };
  }

  function enqueue(
    organizationId: string,
    sessionIds: string[],
    options: { pending?: string[]; at?: Date } = {}
  ) {
    return enqueueSessionAllocationRecomputes(
      {
        organizationId,
        sessionIds,
        implementationPendingSessionIds: new Set(options.pending ?? []),
      },
      options.at ?? RECOMPUTE_QUEUE_NOW
    );
  }

  return { tracker, twoSessions, enqueue };
}

export function readRecomputeRequest(agentSessionId: string) {
  return withDb((db) =>
    db.sessionAllocationRecomputeRequest.findUnique({
      where: { sessionArtifactId: agentSessionId },
    })
  );
}

export function recomputeRequestCount(organizationId: string) {
  return withDb((db) =>
    db.sessionAllocationRecomputeRequest.count({ where: { organizationId } })
  );
}
