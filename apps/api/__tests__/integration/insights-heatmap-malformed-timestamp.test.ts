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

async function createComputeTarget(organizationId: string, userId: string) {
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        machineName: "heatmap-malformed-ts-machine",
        organizationId,
        platform: "darwin",
        userId,
      },
      select: { id: true },
    })
  );
  return target.id;
}

async function seedSessionWithMessages(input: {
  organizationId: string;
  projectId: string;
  userId: string;
  computeTargetId: string;
  messages: Array<{ role: string; timestamp: string }>;
  extraMetadata?: Record<string, unknown>;
}) {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        createdById: input.userId,
        name: "Heatmap malformed-timestamp session",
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
          ...input.extraMetadata,
          messages: input.messages,
        } as Prisma.InputJsonValue,
      },
    })
  );
  return artifact.id;
}

describe.skipIf(!hasDatabase)(
  "insights utilization heatmap — malformed/edge rows are hardened, not fatal",
  () => {
    it("returns 200 with the bad turn omitted when a synced row has a calendar-invalid / junk timestamp", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const projectId = await createTestProject(organizationId, user.id);
        const computeTargetId = await createComputeTarget(
          organizationId,
          user.id
        );

        await seedSessionWithMessages({
          organizationId,
          projectId,
          userId: user.id,
          computeTargetId,
          extraMetadata: { entrypoint: "cli" },
          messages: [
            { role: "human", timestamp: "2026-06-10T10:00:00.000Z" },
            { role: "assistant", timestamp: "2026-06-10T11:00:00.000Z" },
            { role: "human", timestamp: "2026-02-30T10:00:00.000Z" },
            { role: "assistant", timestamp: "2026-13-01T10:00:00.000Z" },
            { role: "human", timestamp: "2026-06-10T25:00:00.000Z" },
            { role: "assistant", timestamp: "2026-06-10T12:00:00ZZjunk" },
            { role: "human", timestamp: "" },
            { role: "assistant", timestamp: "not-a-date" },
          ],
        });

        const ctx = {
          organizationId,
          userId: user.id,
          scope: InsightsScope.Org,
          timeZone: "UTC",
        };

        const result = await insightsService.getUtilization(
          ctx,
          InsightsPeriod.Month,
          NOW
        );

        const heatmap = result.charts.activityHeatmap;
        expect(heatmap).toBeDefined();

        const cellsForDay = (heatmap?.cells ?? []).filter(
          (c) => c.day === "2026-06-10"
        );
        const totalHuman = cellsForDay.reduce((sum, c) => sum + c.human, 0);
        const totalAgent = cellsForDay.reduce((sum, c) => sum + c.agent, 0);
        expect(totalHuman).toBe(1);
        expect(totalAgent).toBe(1);

        const humanCell = cellsForDay.find((c) => c.human > 0);
        expect(humanCell?.hour).toBe(10);
        expect(humanCell?.human).toBe(1);

        const agentCell = cellsForDay.find((c) => c.agent > 0);
        expect(agentCell?.hour).toBe(11);
        expect(agentCell?.agent).toBe(1);
      });
    });

    it("counts a Human turn from a session whose headless predicate is NULL (no entrypoint/permissionMode)", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const projectId = await createTestProject(organizationId, user.id);
        const computeTargetId = await createComputeTarget(
          organizationId,
          user.id
        );

        await seedSessionWithMessages({
          organizationId,
          projectId,
          userId: user.id,
          computeTargetId,
          extraMetadata: {},
          messages: [
            { role: "human", timestamp: "2026-06-10T10:00:00.000Z" },
            { role: "assistant", timestamp: "2026-06-10T11:00:00.000Z" },
          ],
        });

        const ctx = {
          organizationId,
          userId: user.id,
          scope: InsightsScope.Org,
          timeZone: "UTC",
        };

        const result = await insightsService.getUtilization(
          ctx,
          InsightsPeriod.Month,
          NOW
        );

        const cellsForDay = (result.charts.activityHeatmap?.cells ?? []).filter(
          (c) => c.day === "2026-06-10"
        );
        const totalHuman = cellsForDay.reduce((sum, c) => sum + c.human, 0);
        const totalAgent = cellsForDay.reduce((sum, c) => sum + c.agent, 0);
        expect(totalHuman).toBe(1);
        expect(totalAgent).toBe(1);
      });
    });
  }
);
