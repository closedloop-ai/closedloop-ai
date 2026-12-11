import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { ArtifactType, type Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { AGENT_TURN_TIMESTAMPS_METADATA_KEY } from "@repo/lib/agent-sessions/agent-turn-timestamps";
import { HUMAN_TURN_TIMESTAMPS_METADATA_KEY } from "@repo/lib/agent-sessions/human-turn-timestamps";
import { insightsService } from "@/app/insights/service";
import {
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../../utils/db-helpers";

const env = keys();
export const hasDatabase = !!env.DATABASE_URL;

const NOW = new Date("2026-06-15T12:00:00.000Z");
const SESSION_STARTED_AT = new Date("2026-06-10T09:00:00.000Z");
const SESSION_UPDATED_AT = new Date("2026-06-10T13:00:00.000Z");
export const DAY = "2026-06-10";
export const AGENT_HOUR = 11;
export const HUMAN_HOUR = 10;

export const TOTAL_ROUND_TRIPS = 1000;
export const PARENT_ROUND_TRIPS = 44;
export const SUBAGENT_ROUND_TRIPS = TOTAL_ROUND_TRIPS - PARENT_ROUND_TRIPS;

async function createComputeTarget(organizationId: string, userId: string) {
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        machineName: "heatmap-round-trip-basis-machine",
        organizationId,
        platform: "darwin",
        userId,
      },
      select: { id: true },
    })
  );
  return target.id;
}

export async function seedSession(input: {
  organizationId: string;
  projectId: string;
  userId: string;
  computeTargetId: string;
  messages: Array<{ role: string; timestamp: string }>;
  roundTrips: number;
  entrypoint?: string;
  humanTurnTimestamps?: unknown;
  agentTurnTimestamps?: unknown;
}) {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        createdById: input.userId,
        name: "Round-trip basis session",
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
          entrypoint: input.entrypoint ?? "cli",
          messages: input.messages,
          ...(HUMAN_TURN_TIMESTAMPS_METADATA_KEY in input
            ? {
                [HUMAN_TURN_TIMESTAMPS_METADATA_KEY]: input.humanTurnTimestamps,
              }
            : {}),
          ...(AGENT_TURN_TIMESTAMPS_METADATA_KEY in input
            ? {
                [AGENT_TURN_TIMESTAMPS_METADATA_KEY]: input.agentTurnTimestamps,
              }
            : {}),
        } as Prisma.InputJsonValue,
      },
      select: { artifactId: true },
    })
  );
  if (input.roundTrips > 0) {
    await withDb((db) =>
      db.agentSessionTokenEvent.createMany({
        data: Array.from({ length: input.roundTrips }, (_, i) => ({
          agentSessionId: artifact.id,
          externalEventId: `token-event-${i}`,
          model: "claude-opus-4",
          eventCreatedAt: new Date(`${DAY}T${AGENT_HOUR}:00:00.000Z`),
        })),
      })
    );
  }
  return artifact.id;
}

export function assistantRows(count: number) {
  return Array.from({ length: count }, () => ({
    role: "assistant",
    timestamp: `${DAY}T${AGENT_HOUR}:00:00.000Z`,
  }));
}

export function humanRows(count: number) {
  return Array.from({ length: count }, () => ({
    role: "human",
    timestamp: `${DAY}T${HUMAN_HOUR}:00:00.000Z`,
  }));
}

export async function readHeatmapTotals(
  organizationId: string,
  userId: string
) {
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
    human: cells.reduce((sum, cell) => sum + cell.human, 0),
    cells,
  };
}

export async function seedScope() {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const computeTargetId = await createComputeTarget(organizationId, user.id);
  return { organizationId, projectId, userId: user.id, computeTargetId };
}
