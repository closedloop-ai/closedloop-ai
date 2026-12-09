import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  HOUR_MS,
  type SessionWorld,
  seedKeyedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { buildAgentSessionStatusCounts } from "@/app/agent-sessions/service/status-counts";
import type { AgentSessionUsageQuery } from "@/app/agent-sessions/validators";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = Date.now();
const TIMEOUT_MS = 20_000;
const WINDOW = {
  startDate: new Date(NOW - 10 * DAY_MS).toISOString(),
  endDate: new Date(NOW + HOUR_MS).toISOString(),
};
const REPO_ONE = "acme/one";
const REPO_TWO = "acme/two";
const OPUS = "claude-opus";
const GPT = "gpt-5";

describeIfDb("Sessions summary cohort equals the list total (AC-013)", () => {
  async function seedWorld(): Promise<SessionWorld> {
    const world = await seedSessionWorld();
    const [ann, bob] = world.ownerIds;
    const [projectOne, projectTwo] = world.projectIds;
    const at = (offsetMs: number) => new Date(NOW + offsetMs);
    await seedKeyedSessions(world, {
      "in-claude-ann": {
        startedAt: at(-HOUR_MS),
        lastActivityAt: at(-HOUR_MS),
        assigneeId: ann,
        status: SESSION_STATUS.ACTIVE,
        cost: 2,
        repo: REPO_ONE,
        model: OPUS,
        linkedProjectIds: [projectOne],
      },
      "in-codex-bob": {
        startedAt: at(-2 * HOUR_MS),
        lastActivityAt: at(-2 * HOUR_MS),
        harness: "codex",
        assigneeId: bob,
        cost: 3,
        repo: REPO_TWO,
        model: GPT,
        linkedProjectIds: [projectTwo],
      },
      "in-claude-bob-started-before": {
        startedAt: at(-30 * DAY_MS),
        lastActivityAt: at(-3 * HOUR_MS),
        assigneeId: bob,
        cost: 5,
        repo: REPO_ONE,
        model: OPUS,
        linkedProjectIds: [projectOne],
      },
      "in-claude-unassigned": {
        startedAt: at(-HOUR_MS),
        lastActivityAt: at(-HOUR_MS),
        assigneeId: null,
        cost: 1,
        repo: REPO_TWO,
        model: OPUS,
      },
      "out-claude-ann": {
        startedAt: at(-20 * DAY_MS),
        lastActivityAt: at(-20 * DAY_MS),
        assigneeId: ann,
        cost: 7,
        repo: REPO_ONE,
        model: OPUS,
      },
    });
    return world;
  }

  async function listTotal(
    world: SessionWorld,
    filters: AgentSessionUsageQuery
  ): Promise<number> {
    return (
      await agentSessionsService.findSessions({
        organizationId: world.organizationId,
        filters,
      })
    ).total;
  }

  async function summary(world: SessionWorld, filters: AgentSessionUsageQuery) {
    return await agentSessionsService.getUsageSummary({
      organizationId: world.organizationId,
      filters,
    });
  }

  it(
    "counts the list's population on the count card, unfiltered and filtered",
    async () => {
      const world = await seedWorld();
      const [ann, bob] = world.ownerIds;
      const cases: Record<string, [AgentSessionUsageQuery, number]> = {
        window: [WINDOW, 4],
        harness: [{ ...WINDOW, harnesses: ["claude"] }, 3],
        ownerAnd: [{ ...WINDOW, userId: bob, userIds: [bob, ann] }, 2],
      };
      for (const [name, [filters, expected]] of Object.entries(cases)) {
        const total = await listTotal(world, filters);
        const card = (await summary(world, filters)).totalSessions;
        expect({ total, card }, name).toEqual({
          total: expected,
          card: expected,
        });
      }
    },
    TIMEOUT_MS
  );

  it(
    "counts a facet's options as the list total for each, excluding only its own selection",
    async () => {
      const world = await seedWorld();
      const filters = { ...WINDOW, harnesses: ["claude"] };

      const { totalSessions, byHarness } = await summary(world, filters);

      expect(totalSessions).toBe(3);
      expect(
        byHarness.map(({ harness, sessionCount }) => [harness, sessionCount])
      ).toEqual([
        ["claude", await listTotal(world, filters)],
        ["codex", await listTotal(world, { ...WINDOW, harnesses: ["codex"] })],
      ]);
      expect(byHarness.map(({ sessionCount }) => sessionCount)).toEqual([3, 1]);
    },
    TIMEOUT_MS
  );

  it(
    "counts the Repository, Model and Project facets and the statuses excluding only their own selection",
    async () => {
      const world = await seedWorld();
      const [projectOne, projectTwo] = world.projectIds;
      const optionTotals = async (
        options: Record<string, AgentSessionUsageQuery>
      ) =>
        Object.fromEntries(
          await Promise.all(
            Object.entries(options).map(
              async ([option, filters]) =>
                [option, await listTotal(world, filters)] as const
            )
          )
        );

      const { byRepository } = await summary(world, {
        ...WINDOW,
        repositories: [REPO_ONE],
      });
      const { modelFilterOptions } = await summary(world, {
        ...WINDOW,
        models: [GPT],
      });
      const { byProject } = await summary(world, {
        ...WINDOW,
        projectIds: [projectTwo],
      });

      expect(
        Object.fromEntries(
          byRepository.map((option) => [
            option.repositoryFullName,
            option.sessionCount,
          ])
        )
      ).toEqual(
        await optionTotals({
          [REPO_ONE]: { ...WINDOW, repositories: [REPO_ONE] },
          [REPO_TWO]: { ...WINDOW, repositories: [REPO_TWO] },
        })
      );
      expect(
        Object.fromEntries(
          (modelFilterOptions ?? []).map((option) => [
            option.model,
            option.sessionCount,
          ])
        )
      ).toEqual(
        await optionTotals({
          [OPUS]: { ...WINDOW, models: [OPUS] },
          [GPT]: { ...WINDOW, models: [GPT] },
        })
      );
      expect(
        Object.fromEntries(
          (byProject ?? []).map((option) => [
            option.projectId,
            option.sessionCount,
          ])
        )
      ).toEqual(
        await optionTotals({
          [projectOne]: { ...WINDOW, projectIds: [projectOne] },
          [projectTwo]: { ...WINDOW, projectIds: [projectTwo] },
        })
      );
      expect(
        [byRepository, modelFilterOptions ?? [], byProject ?? []].map(
          (options) =>
            options
              .map((option) => option.sessionCount)
              .sort((left, right) => left - right)
        )
      ).toEqual([
        [2, 2],
        [1, 3],
        [1, 2],
      ]);

      const statusFree = await buildAgentSessionStatusCounts({
        organizationId: world.organizationId,
        filters: WINDOW,
      });
      expect(
        await buildAgentSessionStatusCounts({
          organizationId: world.organizationId,
          filters: { ...WINDOW, statuses: [SESSION_STATUS.ACTIVE] },
        })
      ).toEqual(statusFree);
      expect(statusFree.total).toBe(4);
    },
    TIMEOUT_MS
  );

  it(
    "counts each status as the list total for that status, over the list's status-free total",
    async () => {
      const world = await seedWorld();

      const counts = await buildAgentSessionStatusCounts({
        organizationId: world.organizationId,
        filters: WINDOW,
      });

      expect(counts.total).toBe(await listTotal(world, WINDOW));
      expect(counts.countsByStatus).toEqual({
        [SESSION_STATUS.ACTIVE]: await listTotal(world, {
          ...WINDOW,
          statuses: [SESSION_STATUS.ACTIVE],
        }),
        [SESSION_STATUS.INACTIVE]: await listTotal(world, {
          ...WINDOW,
          statuses: [SESSION_STATUS.INACTIVE],
        }),
        [SESSION_STATUS.ERROR]: 0,
      });
      expect(counts.countsByStatus[SESSION_STATUS.ACTIVE]).toBe(1);
    },
    TIMEOUT_MS
  );

  it(
    "keeps the list's scope for a team id outside team scope, where the Prisma cohort narrowed",
    async () => {
      const world = await seedWorld();
      const [, bob] = world.ownerIds;
      const teamId = await withDb(async (db) => {
        const team = await db.team.create({
          data: {
            organizationId: world.organizationId,
            name: "Bob only",
            slug: `bob-only-${world.organizationId}`,
          },
          select: { id: true },
        });
        await db.teamMember.create({
          data: { teamId: team.id, userId: bob },
          select: { id: true },
        });
        return team.id;
      });
      const filters = {
        ...WINDOW,
        viewerScope: AgentSessionViewerScope.Organization,
        teamId,
      };

      expect((await summary(world, filters)).totalSessions).toBe(
        await listTotal(world, filters)
      );
      expect(await listTotal(world, filters)).toBe(4);
    },
    TIMEOUT_MS
  );
});
