import {
  type AgentSessionUsageSummary,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import type {
  AgentSessionListQuery,
  AgentSessionUsageQuery,
} from "@/app/agent-sessions/validators";
import {
  CREATED_BY_A_COST,
  OWNED_BY_A_COST,
  type OwnerCreatorFixture,
  seedOwnerCreatorSplit,
} from "./session-owner-creator.test-fixtures";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const organizations = createCommittedTestOrganizationTracker();

async function liveIds(
  fixture: OwnerCreatorFixture,
  filters: AgentSessionListQuery,
  viewerId?: string
): Promise<string[]> {
  const page = await agentSessionsService.findSessions({
    organizationId: fixture.organizationId,
    filters,
    viewerId,
  });
  return page.items.map((item) => item.id);
}

function createTeamOf(organizationId: string, userId: string): Promise<string> {
  return withDb(async (db) => {
    const team = await db.team.create({
      data: { organizationId, name: "Team A", slug: `team-a-${userId}` },
      select: { id: true },
    });
    await db.teamMember.create({
      data: { teamId: team.id, userId },
      select: { id: true },
    });
    return team.id;
  });
}

function ownerBreakdown(summary: AgentSessionUsageSummary) {
  return summary.byUser.map((row) => ({
    userId: row.userId,
    sessionCount: row.sessionCount,
    estimatedCost: row.estimatedCost,
  }));
}

describeIfDb(
  "live Sessions reads filter Owner and Created by (ISS-12251)",
  () => {
    afterEach(async () => {
      await organizations.cleanup();
    });

    it("filters the Owner facet by the assignee on the live list", async () => {
      const fixture = await seedOwnerCreatorSplit(organizations);
      const filters = { userIds: [fixture.personA] };

      expect(await liveIds(fixture, filters)).toEqual([fixture.ownedByA]);
    });

    it("scopes the userId deep link by the assignee on the live list, intersected with the Owner facet", async () => {
      const fixture = await seedOwnerCreatorSplit(organizations);
      const deepLink = { userId: fixture.personA };
      expect(await liveIds(fixture, deepLink)).toEqual([fixture.ownedByA]);

      const withA = {
        userId: fixture.personA,
        userIds: [fixture.personA, fixture.personC],
      };
      expect(await liveIds(fixture, withA)).toEqual([fixture.ownedByA]);
      const withoutA = { userId: fixture.personA, userIds: [fixture.personC] };
      expect(await liveIds(fixture, withoutA)).toEqual([]);
    });

    it("keeps the userId deep link on the per-owner breakdown, even when the Owner facet names someone else", async () => {
      const fixture = await seedOwnerCreatorSplit(organizations);
      const expected = [
        {
          userId: fixture.personA,
          sessionCount: 1,
          estimatedCost: OWNED_BY_A_COST,
        },
      ];
      for (const filters of [
        { userId: fixture.personA },
        { userId: fixture.personA, userIds: [fixture.personC] },
      ] satisfies AgentSessionUsageQuery[]) {
        const input = { organizationId: fixture.organizationId, filters };
        const live = await agentSessionsService.getUsageSummary(input);
        expect(ownerBreakdown(live)).toEqual(expected);
      }
    });

    it.each([
      ["user", "asc"],
      ["user", "desc"],
      ["assignee", "asc"],
      ["assignee", "desc"],
    ] as const)(
      "orders sortBy=%s %s by the assignee's name on the live list",
      async (sortBy, sortDir) => {
        const fixture = await seedOwnerCreatorSplit(organizations);
        const byAssignee =
          sortDir === "asc"
            ? [fixture.ownedByA, fixture.createdByA]
            : [fixture.createdByA, fixture.ownedByA];

        expect(await liveIds(fixture, { sortBy, sortDir })).toEqual(byAssignee);
        expect(
          await liveIds(fixture, { sorts: [{ column: sortBy, dir: sortDir }] })
        ).toEqual(byAssignee);
      }
    );

    it("breaks per-owner usage down by the assignee", async () => {
      const fixture = await seedOwnerCreatorSplit(organizations);
      const input = {
        organizationId: fixture.organizationId,
        filters: {} satisfies AgentSessionUsageQuery,
      };
      const expected = [
        {
          userId: fixture.personA,
          sessionCount: 1,
          estimatedCost: OWNED_BY_A_COST,
        },
        {
          userId: fixture.personC,
          sessionCount: 1,
          estimatedCost: CREATED_BY_A_COST,
        },
      ].sort((left, right) => left.userId.localeCompare(right.userId));

      const live = await agentSessionsService.getUsageSummary(input);
      expect(ownerBreakdown(live)).toEqual(expected);
    });

    it("scopes the per-owner breakdown to the filtered population, minus the Owner facet's own selection", async () => {
      const fixture = await seedOwnerCreatorSplit(organizations);
      await createTestSessionDetail({
        organizationId: fixture.organizationId,
        userId: fixture.personA,
        label: "owned-by-a-out-of-window",
        sessionTimestamp: new Date("2025-01-15T00:00:00Z"),
        cost: { estimatedCost: 300 },
      });
      const window = {
        startDate: "2026-05-01T00:00:00.000Z",
        endDate: "2026-05-31T23:59:59.999Z",
      };
      const expected = [
        {
          userId: fixture.personA,
          sessionCount: 1,
          estimatedCost: OWNED_BY_A_COST,
        },
        {
          userId: fixture.personC,
          sessionCount: 1,
          estimatedCost: CREATED_BY_A_COST,
        },
      ].sort((left, right) => left.userId.localeCompare(right.userId));

      for (const filters of [
        window,
        { ...window, userIds: [fixture.personA] },
      ] satisfies AgentSessionUsageQuery[]) {
        const input = { organizationId: fixture.organizationId, filters };
        const live = await agentSessionsService.getUsageSummary(input);
        expect(ownerBreakdown(live)).toEqual(expected);
      }
    });

    it("pins viewerScope=self to Created by, ANDed with the Owner facet", async () => {
      const fixture = await seedOwnerCreatorSplit(organizations);
      const self = { viewerScope: AgentSessionViewerScope.Self };
      for (const [filters, expected] of [
        [self, [fixture.createdByA]],
        [{ ...self, userIds: [fixture.personC] }, [fixture.createdByA]],
        [{ ...self, userIds: [fixture.personA] }, []],
      ] satisfies [AgentSessionListQuery, string[]][]) {
        expect(await liveIds(fixture, filters, fixture.personA)).toEqual(
          expected
        );
      }

      const input = {
        organizationId: fixture.organizationId,
        filters: self,
        viewerId: fixture.personA,
      };
      const live = await agentSessionsService.getUsageSummary(input);
      expect(live.totalSessions).toBe(1);
      expect(live.totalEstimatedCost).toBeCloseTo(CREATED_BY_A_COST, 6);
      expect(live.mergedPrCount).toBeNull();
    });

    it("scopes viewerScope=team to sessions a member created", async () => {
      const fixture = await seedOwnerCreatorSplit(organizations);
      const teamId = await createTeamOf(
        fixture.organizationId,
        fixture.personA
      );
      const filters = { viewerScope: AgentSessionViewerScope.Team, teamId };

      expect(await liveIds(fixture, filters)).toEqual([fixture.createdByA]);

      const input = { organizationId: fixture.organizationId, filters };
      const live = await agentSessionsService.getUsageSummary(input);
      expect(live.totalSessions).toBe(1);
      expect(live.totalEstimatedCost).toBeCloseTo(CREATED_BY_A_COST, 6);
    });

    it("scopes the usage totals by the assignee", async () => {
      const fixture = await seedOwnerCreatorSplit(organizations);
      for (const filters of [
        { userIds: [fixture.personA] },
        { userId: fixture.personA },
      ] satisfies AgentSessionUsageQuery[]) {
        const input = { organizationId: fixture.organizationId, filters };
        const live = await agentSessionsService.getUsageSummary(input);
        expect(live.totalSessions).toBe(1);
        expect(live.totalEstimatedCost).toBeCloseTo(OWNED_BY_A_COST, 6);
        expect(live.mergedPrCount).toBe(1);
      }
    });
  }
);
