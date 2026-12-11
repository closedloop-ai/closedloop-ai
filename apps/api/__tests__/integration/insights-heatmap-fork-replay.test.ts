import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { ArtifactType, type Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { insightsService } from "@/app/insights/service";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const NOW = new Date("2026-06-15T12:00:00.000Z");
const SESSION_STARTED_AT = new Date("2026-06-10T09:00:00.000Z");
const SESSION_UPDATED_AT = new Date("2026-06-10T13:00:00.000Z");
const DAY = "2026-06-10";

type SeededMessage = {
  role: string;
  timestamp: string;
  isForkReplayed?: unknown;
};

async function createComputeTarget(organizationId: string, userId: string) {
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        machineName: "heatmap-fork-replay-machine",
        organizationId,
        platform: "darwin",
        userId,
      },
      select: { id: true },
    })
  );
  return target.id;
}

async function seedForkSession(input: {
  organizationId: string;
  projectId: string;
  userId: string;
  computeTargetId: string;
  messages: SeededMessage[];
}) {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        createdById: input.userId,
        name: "Fork-replay heatmap session",
        organizationId: input.organizationId,
        projectId: input.projectId,
        status: "completed",
        type: ArtifactType.SESSION,
      },
      select: { id: true },
    })
  );
  await withDb((db) =>
    db.sessionDetail.create({
      data: {
        organizationId: input.organizationId,
        artifactId: artifact.id,
        computeTargetId: input.computeTargetId,
        externalSessionId: `session-${artifact.id}`,
        harness: "claude",
        model: "claude-opus-4",
        sessionStartedAt: SESSION_STARTED_AT,
        lastActivityAt: SESSION_STARTED_AT,
        sessionUpdatedAt: SESSION_UPDATED_AT,
        metadata: {
          entrypoint: "cli",
          messages: input.messages,
        } as Prisma.InputJsonValue,
      },
      select: { artifactId: true },
    })
  );
  return artifact.id;
}

async function bucketTotals(organizationId: string, userId: string) {
  const result = await insightsService.getUtilization(
    {
      organizationId,
      userId,
      scope: InsightsScope.Org,
      timeZone: "UTC",
    },
    InsightsPeriod.Month,
    NOW
  );
  const cells = (result.charts.activityHeatmap?.cells ?? []).filter(
    (cell) => cell.day === DAY
  );
  return {
    agent: cells.reduce((sum, cell) => sum + cell.agent, 0),
    agentHours: cells.filter((cell) => cell.agent > 0).map((cell) => cell.hour),
    human: cells.reduce((sum, cell) => sum + cell.human, 0),
  };
}

describe.skipIf(!hasDatabase)(
  "insights utilization heatmap — a fork is not credited with its parent's turns",
  () => {
    it("omits replayed turns from the buckets and counts only the fork's own", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const projectId = await createTestProject(organizationId, user.id);
        const computeTargetId = await createComputeTarget(
          organizationId,
          user.id
        );

        await seedForkSession({
          organizationId,
          projectId,
          userId: user.id,
          computeTargetId,
          messages: [
            {
              role: "assistant",
              timestamp: "2026-06-10T10:00:00.000Z",
              isForkReplayed: true,
            },
            {
              role: "assistant",
              timestamp: "2026-06-10T10:30:00.000Z",
              isForkReplayed: true,
            },
            { role: "assistant", timestamp: "2026-06-10T11:00:00.000Z" },
          ],
        });

        const totals = await bucketTotals(organizationId, user.id);
        expect(totals.agent).toBe(1);
        expect(totals.agentHours).toEqual([11]);
      });
    });

    it("keeps a turn whose isForkReplayed is a non-boolean, and does not error", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const projectId = await createTestProject(organizationId, user.id);
        const computeTargetId = await createComputeTarget(
          organizationId,
          user.id
        );

        await seedForkSession({
          organizationId,
          projectId,
          userId: user.id,
          computeTargetId,
          messages: [
            { role: "assistant", timestamp: "2026-06-10T10:00:00.000Z" },
            {
              role: "assistant",
              timestamp: "2026-06-10T10:15:00.000Z",
              isForkReplayed: 2,
            },
            {
              role: "assistant",
              timestamp: "2026-06-10T10:30:00.000Z",
              isForkReplayed: "maybe",
            },
            {
              role: "assistant",
              timestamp: "2026-06-10T10:45:00.000Z",
              isForkReplayed: {},
            },
            {
              role: "assistant",
              timestamp: "2026-06-10T11:00:00.000Z",
              isForkReplayed: null,
            },
          ],
        });

        const totals = await bucketTotals(organizationId, user.id);
        expect(totals.agent).toBe(5);
      });
    });
  }
);
