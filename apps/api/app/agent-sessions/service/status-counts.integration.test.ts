import {
  AGENT_SESSION_COUNTED_STATUSES,
  type AgentSessionStatusCountsResponse,
} from "@repo/api/src/types/agent-session-status-counts";
import {
  SESSION_STATUS,
  STALE_SESSION_DISPLAY_THRESHOLD_HOURS,
} from "@repo/api/src/types/session-status";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "../service";
import { buildAgentSessionStatusCounts } from "./status-counts";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

const MINUTE_MS = 60_000;
const UNRECOGNIZED_STATUS = "future-spelling-from-a-newer-producer";

describeIfDb("Sessions status counts against real Postgres (ISS-8858)", () => {
  it("returns, for every displayed status, exactly what the list read returns for that status", async () => {
    const { organizationId } = await seedDisplayedStatusPopulation();

    const counts = await buildAgentSessionStatusCounts(
      scopedInput(organizationId)
    );

    for (const status of AGENT_SESSION_COUNTED_STATUSES) {
      const list = await agentSessionsService.findSessions({
        ...scopedInput(organizationId),
        filters: { quality: "all", statuses: [status] },
      });
      expect(
        counts.countsByStatus[status],
        `count for "${status}" must equal the list total for the same filters`
      ).toBe(list.total);
    }
  });

  it("buckets its population on the persisted column, and never past its own total", async () => {
    const { organizationId } = await seedDisplayedStatusPopulation();

    const counts = await buildAgentSessionStatusCounts(
      scopedInput(organizationId)
    );

    expect(counts.countsByStatus).toEqual({
      [SESSION_STATUS.ACTIVE]: 5,
      [SESSION_STATUS.INACTIVE]: 1,
      [SESSION_STATUS.ERROR]: 1,
    });
    expect(counts.total).toBe(8);
    expect(sumBuckets(counts)).toBe(counts.total - 1);
    for (const count of Object.values(counts.countsByStatus)) {
      expect(count).toBeLessThanOrEqual(counts.total);
    }
  });

  it("never lets a narrower filter increase a count", async () => {
    const { organizationId } = await seedDisplayedStatusPopulation();

    const wide = await buildAgentSessionStatusCounts(
      scopedInput(organizationId)
    );
    const narrow = await buildAgentSessionStatusCounts({
      ...scopedInput(organizationId),
      filters: {
        quality: "all",
        startDate: new Date(Date.now() - 60 * MINUTE_MS).toISOString(),
      },
    });

    expect(narrow.total).toBeLessThan(wide.total);
    for (const status of AGENT_SESSION_COUNTED_STATUSES) {
      expect(
        narrow.countsByStatus[status],
        `narrowing must not grow the "${status}" bucket`
      ).toBeLessThanOrEqual(wide.countsByStatus[status]);
    }
    expect(sumBuckets(narrow)).toBe(narrow.total - 1);
  });

  it("counts no session belonging to another organization", async () => {
    const { organizationId } = await seedDisplayedStatusPopulation();
    const foreign = await seedOrgWithOwner();
    await createTestSessionDetail({
      organizationId: foreign.organizationId,
      userId: foreign.userId,
      label: "foreign-active",
      sessionTimestamp: new Date(),
    });

    const counts = await buildAgentSessionStatusCounts(
      scopedInput(organizationId)
    );
    const foreignCounts = await buildAgentSessionStatusCounts(
      scopedInput(foreign.organizationId)
    );

    expect(counts.total).toBe(8);
    expect(counts.countsByStatus[SESSION_STATUS.ACTIVE]).toBe(5);
    expect(foreignCounts.total).toBe(1);
    expect(foreignCounts.countsByStatus[SESSION_STATUS.ACTIVE]).toBe(1);
  });
});

function sumBuckets(counts: AgentSessionStatusCountsResponse): number {
  return Object.values(counts.countsByStatus).reduce(
    (total, count) => total + count,
    0
  );
}

function scopedInput(organizationId: string) {
  return {
    organizationId,
    filters: { quality: "all" as const },
  };
}

async function seedOrgWithOwner(): Promise<{
  organizationId: string;
  userId: string;
}> {
  const organizationId = await committedOrganizations.create();
  const owner = await createTestUser(organizationId);
  return { organizationId, userId: owner.id };
}

async function seedDisplayedStatusPopulation(): Promise<{
  organizationId: string;
  userId: string;
}> {
  const owner = await seedOrgWithOwner();
  const now = Date.now();
  const fresh = new Date(now - MINUTE_MS);
  const staleAnchor = new Date(
    now - (STALE_SESSION_DISPLAY_THRESHOLD_HOURS + 1) * 60 * MINUTE_MS
  );
  const seed = (
    label: string,
    row: Parameters<typeof createTestSessionDetail>[0] extends infer T
      ? Omit<T, "organizationId" | "userId" | "label">
      : never
  ) => createTestSessionDetail({ ...owner, label, ...row });

  await seed("active", { sessionTimestamp: fresh });
  await seed("waiting", {
    sessionTimestamp: fresh,
    awaitingInputSince: new Date(now - 30 * MINUTE_MS),
  });
  await seed("stale", {
    sessionTimestamp: staleAnchor,
    lastActivityAt: staleAnchor,
  });
  await seed("inactive", {
    sessionTimestamp: fresh,
    status: SESSION_STATUS.INACTIVE,
  });
  await seed("error", {
    sessionTimestamp: fresh,
    status: SESSION_STATUS.ERROR,
  });
  await seed("reconciled-inactive", {
    sessionTimestamp: new Date(now - 3 * MINUTE_MS),
    lastActivityAt: new Date(now - 3 * MINUTE_MS),
    sessionEndedAt: new Date(now - 2 * MINUTE_MS),
    endsWithError: false,
  });
  await seed("reconciled-error", {
    sessionTimestamp: new Date(now - 3 * MINUTE_MS),
    lastActivityAt: new Date(now - 3 * MINUTE_MS),
    sessionEndedAt: new Date(now - 2 * MINUTE_MS),
    endsWithError: true,
  });
  await seed("unknown", {
    sessionTimestamp: fresh,
    status: UNRECOGNIZED_STATUS,
  });
  return owner;
}
