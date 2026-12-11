import { randomUUID } from "node:crypto";
import { InsightsPeriod } from "@closedloop-ai/loops-api/insights";
import { SessionTraceThrottleSourceType } from "@repo/api/src/types/agent-session";
import { InsightsScope } from "@repo/api/src/types/insights";
import { LossClass } from "@repo/api/src/types/session-analytics";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { fetchLostWork } from "@/app/insights/lost-work";
import {
  fetchLossGrid,
  fetchLossPersonGrid,
  fetchLossTrendGrid,
  fetchLostSessionCandidates,
} from "@/app/insights/lost-work-queries";
import { fetchTokenOpsWaste } from "@/app/insights/tokenops-waste";
import {
  fetchModelMedianTokens,
  fetchModelSpendGrid,
  fetchSpendGrid,
} from "@/app/insights/tokenops-waste-queries";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const NOW = new Date("2026-06-15T12:00:00.000Z");
const STARTED_AT = new Date("2026-06-10T09:00:00.000Z");
const ENDED_AT = new Date("2026-06-10T10:30:00.000Z");
const EARLY_STARTED_AT = new Date("2026-05-20T09:00:00.000Z");
const EARLY_ENDED_AT = new Date("2026-05-20T10:30:00.000Z");

const SEEDED_MODEL = "claude-opus-4";
const SEEDED_INPUT_TOKENS = 1000n;
const SEEDED_OUTPUT_TOKENS = 2000n;
const SEEDED_CACHE_READ_TOKENS = 500n;
const SEEDED_CACHE_WRITE_TOKENS = 100n;
const SEEDED_WORK_TOKENS = Number(
  SEEDED_INPUT_TOKENS + SEEDED_OUTPUT_TOKENS + SEEDED_CACHE_WRITE_TOKENS
);
const SEEDED_BILLED_TOKENS =
  SEEDED_WORK_TOKENS + Number(SEEDED_CACHE_READ_TOKENS);
const SEEDED_USAGE_SESSIONS = 4;

const OUT_OF_WINDOW_MODEL = "gpt-5.4-out-of-window";
const OUT_OF_WINDOW_STARTED_AT = new Date("2026-03-10T09:00:00.000Z");
const OUT_OF_WINDOW_ENDED_AT = new Date("2026-03-10T10:30:00.000Z");

type SeedInput = {
  organizationId: string;
  projectId: string;
  userId: string;
  computeTargetId: string;
  endsWithError: boolean | null;
  status: string;
  filesChanged: number;
  pullRequests?: Prisma.InputJsonValue;
  throttleSources?: Prisma.InputJsonValue;
  estimatedCostUsd?: string;
  startedAt?: Date;
  endedAt?: Date;
  usageModel?: string;
};

async function createComputeTarget(organizationId: string, userId: string) {
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        machineName: "iss5263-groupby-machine",
        organizationId,
        platform: "darwin",
        userId,
      },
      select: { id: true },
    })
  );
  return target.id;
}

async function seedSession(input: SeedInput): Promise<string> {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        createdById: input.userId,
        name: "ISS-5263 group-by session",
        organizationId: input.organizationId,
        projectId: input.projectId,
        status: input.status,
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
        endsWithError: input.endsWithError,
        externalSessionId: `iss5263-${artifact.id}`,
        filesChanged: input.filesChanged,
        harness: "claude",
        model: "claude-opus-4",
        pullRequests: input.pullRequests,
        repositoryFullName: "closedloop-ai/closedloop-ai",
        sessionEndedAt: input.endedAt ?? ENDED_AT,
        sessionStartedAt: input.startedAt ?? STARTED_AT,
        lastActivityAt: input.startedAt ?? STARTED_AT,
        sessionUpdatedAt: input.endedAt ?? ENDED_AT,
        throttleSources: input.throttleSources,
      },
    })
  );
  if (input.estimatedCostUsd) {
    await withDb((db) =>
      db.agentSessionTokenUsage.create({
        data: {
          agentSessionId: artifact.id,
          cacheReadTokens: SEEDED_CACHE_READ_TOKENS,
          cacheWriteTokens: SEEDED_CACHE_WRITE_TOKENS,
          estimatedCost: input.estimatedCostUsd,
          inputTokens: SEEDED_INPUT_TOKENS,
          model: input.usageModel ?? SEEDED_MODEL,
          outputTokens: SEEDED_OUTPUT_TOKENS,
        },
      })
    );
  }
  return artifact.id;
}

async function seedPopulation(): Promise<{
  organizationId: string;
  userId: string;
}> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const computeTargetId = await createComputeTarget(organizationId, user.id);
  const base = {
    computeTargetId,
    organizationId,
    projectId,
    userId: user.id,
  };

  await seedSession({
    ...base,
    endsWithError: true,
    estimatedCostUsd: "4.500000",
    filesChanged: 0,
    pullRequests: { note: "free-form JSON that is not a PR array" },
    status: SESSION_STATUS.ERROR,
    throttleSources: [
      {
        observedAt: STARTED_AT.toISOString(),
        provider: "anthropic",
        sourceType: SessionTraceThrottleSourceType.ProviderRateLimit,
      },
    ],
  });

  await seedSession({
    ...base,
    endsWithError: true,
    estimatedCostUsd: "1.250000",
    filesChanged: 0,
    status: SESSION_STATUS.ERROR,
  });

  await seedSession({
    ...base,
    endsWithError: false,
    estimatedCostUsd: "2.000000",
    filesChanged: 7,
    status: SESSION_STATUS.INACTIVE,
  });

  await seedSession({
    ...base,
    endsWithError: false,
    filesChanged: 0,
    status: SESSION_STATUS.ACTIVE,
  });

  await seedSession({
    ...base,
    endedAt: EARLY_ENDED_AT,
    endsWithError: true,
    estimatedCostUsd: "0.750000",
    filesChanged: 0,
    startedAt: EARLY_STARTED_AT,
    status: SESSION_STATUS.ERROR,
  });

  await seedSession({
    ...base,
    endedAt: OUT_OF_WINDOW_ENDED_AT,
    endsWithError: false,
    estimatedCostUsd: "9.990000",
    filesChanged: 7,
    startedAt: OUT_OF_WINDOW_STARTED_AT,
    status: SESSION_STATUS.INACTIVE,
    usageModel: OUT_OF_WINDOW_MODEL,
  });

  return { organizationId, userId: user.id };
}

describe.skipIf(!hasDatabase)(
  "session-analytics grouped reads plan against a real Postgres (ISS-5263)",
  () => {
    const scope = Prisma.sql`a.organization_id = ${randomUUID()}::uuid`;
    const windowStart = new Date("2026-06-01T00:00:00.000Z");
    const windowEnd = new Date("2026-06-30T23:59:59.000Z");
    const splitAt = new Date("2026-06-15T00:00:00.000Z");

    it("plans the lost-work signal grid", async () => {
      await expect(
        fetchLossGrid(scope, windowStart, windowEnd)
      ).resolves.toEqual([]);
    });

    it("plans the lost-work daily trend grid", async () => {
      const result = await fetchLossTrendGrid(
        scope,
        windowStart,
        windowEnd,
        "America/New_York"
      );
      expect(result.rows).toEqual([]);
    });

    it("plans the lost-work per-engineer grid", async () => {
      await expect(
        fetchLossPersonGrid(scope, windowStart, windowEnd, splitAt)
      ).resolves.toEqual([]);
    });

    it("plans the lost-session candidate scan", async () => {
      await expect(
        fetchLostSessionCandidates(scope, windowStart, windowEnd, 12)
      ).resolves.toEqual([]);
    });

    it("plans the TokenOps spend grid", async () => {
      await expect(
        fetchSpendGrid(scope, windowStart, windowEnd)
      ).resolves.toEqual([]);
    });

    it("plans the TokenOps per-model spend grid", async () => {
      await expect(
        fetchModelSpendGrid(scope, windowStart, windowEnd)
      ).resolves.toEqual([]);
    });

    it("plans the TokenOps per-model median read", async () => {
      await expect(
        fetchModelMedianTokens(scope, windowStart, windowEnd)
      ).resolves.toEqual([]);
    });
  }
);

describe.skipIf(!hasDatabase)(
  "session-analytics screens over a seeded population (ISS-5263)",
  () => {
    it("resolves every Lost-work widget instead of failing the GROUP BY", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, userId } = await seedPopulation();

        const result = await fetchLostWork(
          {
            organizationId,
            scope: InsightsScope.Org,
            timeZone: "UTC",
            userId,
          },
          InsightsPeriod.Month,
          NOW
        );

        expect(result.unavailableWidgets).toEqual([]);

        expect(result.totals.sessionCount).toBe(5);
        expect(result.totals.sessionsByClass[LossClass.Systemic]).toBe(1);
        expect(result.totals.sessionsByClass[LossClass.Actionable]).toBe(2);
        expect(result.totals.sessionsByClass[LossClass.Unattributed]).toBe(1);
        expect(
          result.totals.minutesByClass[LossClass.Systemic]
        ).toBeGreaterThan(0);
        expect(result.totals.totalMinutes).toBeGreaterThan(0);
        expect(result.totals.productiveMinutes).toBeGreaterThan(0);
        expect(result.systemicCauses.length).toBeGreaterThan(0);
        expect(result.behavioralCauses.length).toBeGreaterThan(0);
        expect(result.lostSessions.length).toBe(4);
        expect(
          result.lostSessions.filter(
            (row) => row.lossClass === LossClass.Unattributed
          )
        ).toHaveLength(result.totals.sessionsByClass[LossClass.Unattributed]);
        expect(result.trend.length).toBeGreaterThan(0);
        expect(result.people.length).toBe(1);
      });
    });

    it("resolves the Lost-work per-engineer grid, whose split bound is a per-request parameter", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, userId } = await seedPopulation();

        const result = await fetchLostWork(
          {
            organizationId,
            scope: InsightsScope.Org,
            timeZone: "UTC",
            userId,
          },
          InsightsPeriod.Month,
          NOW
        );

        expect(result.unavailableWidgets).toEqual([]);
        expect(result.people).toHaveLength(1);
        expect(result.people[0]?.sessionCount).toBe(5);
        expect(result.people[0]?.systemicSessions).toBe(1);
        expect(result.people[0]?.actionableSessions).toBe(2);
        expect(result.people[0]?.unattributedSessions).toBe(1);
      });
    });

    it("resolves every TokenOps waste widget instead of failing the GROUP BY", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, userId } = await seedPopulation();

        const result = await fetchTokenOpsWaste(
          {
            organizationId,
            scope: InsightsScope.Org,
            timeZone: "UTC",
            userId,
          },
          InsightsPeriod.Month,
          NOW
        );

        expect(result.unavailableWidgets).toEqual([]);
        expect(result.totalSpendUsd).toBeGreaterThan(0);
        expect(result.outcomes.length).toBeGreaterThan(0);
        expect(result.models.length).toBeGreaterThan(0);
        expect(result.waste.highUsd).toBeGreaterThan(0);
      });
    });

    it("reads job size and the rate denominator off different token bases", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId } = await seedPopulation();
        const scope = Prisma.sql`a.organization_id = ${organizationId}::uuid`;
        const start = new Date("2026-05-01T00:00:00.000Z");
        const end = new Date("2026-06-30T23:59:59.000Z");

        const [grid, medians] = await Promise.all([
          fetchModelSpendGrid(scope, start, end),
          fetchModelMedianTokens(scope, start, end),
        ]);

        expect(medians).toEqual([
          {
            medianTokens: SEEDED_BILLED_TOKENS,
            medianWorkTokens: SEEDED_WORK_TOKENS,
            model: SEEDED_MODEL,
          },
        ]);
        expect(grid.reduce((sum, row) => sum + row.sessions, 0)).toBe(
          SEEDED_USAGE_SESSIONS
        );
        expect(
          grid.reduce((sum, row) => sum + Number(row.tokens ?? 0), 0)
        ).toBe(SEEDED_BILLED_TOKENS * SEEDED_USAGE_SESSIONS);
        expect(SEEDED_BILLED_TOKENS).not.toBe(SEEDED_WORK_TOKENS);
        expect(medians.map((row) => row.model)).not.toContain(
          OUT_OF_WINDOW_MODEL
        );
        expect(grid.map((row) => row.model)).not.toContain(OUT_OF_WINDOW_MODEL);
      });
    });

    it("resolves the same reads scoped to a single engineer", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, userId } = await seedPopulation();
        const ctx = {
          organizationId,
          scope: InsightsScope.Me,
          timeZone: "America/New_York",
          userId,
        };

        const lostWork = await fetchLostWork(ctx, InsightsPeriod.Month, NOW);
        const tokenOps = await fetchTokenOpsWaste(
          ctx,
          InsightsPeriod.Month,
          NOW
        );

        expect(lostWork.unavailableWidgets).toEqual([]);
        expect(tokenOps.unavailableWidgets).toEqual([]);
        expect(lostWork.totals.sessionCount).toBe(5);
        expect(tokenOps.totalSpendUsd).toBeGreaterThan(0);
      });
    });
  }
);
