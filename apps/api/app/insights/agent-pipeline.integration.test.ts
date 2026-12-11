import { InsightsScope } from "@repo/api/src/types/insights";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, type Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { fetchAgentPipelineGraph } from "@/app/insights/agent-pipeline";
import { sessionScopeSql } from "@/app/insights/service/scope";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const WINDOW_START = new Date("2026-06-01T00:00:00.000Z");
const WINDOW_END = new Date("2026-06-30T23:59:59.000Z");
const IN_WINDOW = new Date("2026-06-15T00:00:00.000Z");
const BEFORE_WINDOW = new Date("2026-05-15T00:00:00.000Z");
const AFTER_WINDOW = new Date("2026-07-15T00:00:00.000Z");

type SeedAgent = {
  externalAgentId: string;
  parentExternalAgentId?: string;
  subagentType?: string;
  type?: string;
  status: string;
  startedAt?: string;
  endedAt?: string;
};

describeIfDb("fetchAgentPipelineGraph", () => {
  it("aggregates one node per subagent type over the scoped window", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId } = await seedPipelineFixture();

      const graph = await fetchAgentPipelineGraph(
        orgScopeSql(organizationId),
        WINDOW_START,
        WINDOW_END
      );

      expect(graph.nodes.map((node) => node.subagentType)).toEqual([
        "planner",
        "reviewer",
        "builder",
      ]);
    });
  });

  it("counts a type's runs, outcomes, distinct sessions, and mean duration", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId } = await seedPipelineFixture();

      const graph = await fetchAgentPipelineGraph(
        orgScopeSql(organizationId),
        WINDOW_START,
        WINDOW_END
      );

      expect(
        graph.nodes.find((node) => node.subagentType === "reviewer")
      ).toEqual({
        subagentType: "reviewer",
        total: 3,
        completed: 2,
        errors: 1,
        sessions: 2,
        successRate: (2 / 3) * 100,
        avgDuration: null,
        trend: [],
      });
      expect(
        graph.nodes.find((node) => node.subagentType === "planner")?.avgDuration
      ).toBe(20);
    });
  });

  it("joins a child to its parent only within the same session", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId } = await seedPipelineFixture();

      const graph = await fetchAgentPipelineGraph(
        orgScopeSql(organizationId),
        WINDOW_START,
        WINDOW_END
      );

      expect(graph.edges).toEqual([
        { source: "planner", target: "reviewer", weight: 2 },
        { source: "builder", target: "reviewer", weight: 1 },
      ]);
    });
  });

  it("excludes sessions outside the window and outside the scope", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId } = await seedPipelineFixture();

      const graph = await fetchAgentPipelineGraph(
        orgScopeSql(organizationId),
        WINDOW_START,
        WINDOW_END
      );

      const types = graph.nodes.map((node) => node.subagentType);
      expect(types).not.toContain("archivist");
      expect(types).not.toContain("futurist");
      expect(types).not.toContain("intruder");
    });
  });
});

function orgScopeSql(organizationId: string): Prisma.Sql {
  return sessionScopeSql({
    organizationId,
    userId: organizationId,
    scope: InsightsScope.Org,
  });
}

async function seedPipelineFixture(): Promise<{ organizationId: string }> {
  const organizationId = await createTestOrganization();
  const otherOrganizationId = await createTestOrganization();

  await seedSession(organizationId, "a", IN_WINDOW, [
    {
      externalAgentId: "shared-1",
      subagentType: "planner",
      status: "completed",
      startedAt: "2026-06-15T00:00:00.000Z",
      endedAt: "2026-06-15T00:00:10.000Z",
    },
    {
      externalAgentId: "a-child-1",
      parentExternalAgentId: "shared-1",
      subagentType: "reviewer",
      status: "completed",
    },
    {
      externalAgentId: "a-child-2",
      parentExternalAgentId: "shared-1",
      subagentType: "reviewer",
      status: "failed",
    },
    { externalAgentId: "a-solo", subagentType: "planner", status: "completed" },
  ]);

  await seedSession(organizationId, "b", IN_WINDOW, [
    {
      externalAgentId: "shared-1",
      subagentType: "builder",
      status: "completed",
    },
    {
      externalAgentId: "b-child-1",
      parentExternalAgentId: "shared-1",
      subagentType: "reviewer",
      status: "completed",
    },
    {
      externalAgentId: "b-planner",
      subagentType: "planner",
      status: "completed",
      startedAt: "2026-06-15T00:00:00.000Z",
      endedAt: "2026-06-15T00:00:30.000Z",
    },
  ]);

  await seedSession(organizationId, "before", BEFORE_WINDOW, [
    { externalAgentId: "c-1", subagentType: "archivist", status: "completed" },
  ]);
  await seedSession(organizationId, "after", AFTER_WINDOW, [
    { externalAgentId: "d-1", subagentType: "futurist", status: "completed" },
  ]);
  await seedSession(otherOrganizationId, "other", IN_WINDOW, [
    { externalAgentId: "e-1", subagentType: "intruder", status: "completed" },
  ]);

  return { organizationId };
}

async function seedSession(
  organizationId: string,
  label: string,
  startedAt: Date,
  agents: SeedAgent[]
): Promise<void> {
  const user = await createTestUser(organizationId);
  await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.SESSION,
        name: `pipeline-session-${label}`,
        status: SESSION_STATUS.INACTIVE,
      },
      select: { id: true },
    });
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: `pipeline-machine-${label}`,
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId,
        artifactId: artifact.id,
        computeTargetId: computeTarget.id,
        externalSessionId: `pipeline-ext-${label}`,
        harness: "claude",
        sessionStartedAt: startedAt,
        sessionUpdatedAt: startedAt,
        lastActivityAt: startedAt,
        agents,
      },
      select: { artifactId: true },
    });
  });
}
