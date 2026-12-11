import { InsightsPeriod } from "@closedloop-ai/loops-api/insights";
import { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import { DocumentStatus } from "@repo/api/src/types/document";
import { InsightsScope } from "@repo/api/src/types/insights";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { SESSION_ALLOCATION_POLICY_VERSION } from "@/app/agent-sessions/service/attribution/session-allocation-inputs";
import { fetchTokenCapitalization } from "@/app/insights/token-capitalization";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestSessionDetail,
  createTestUser,
} from "../utils/db-helpers";

const hasDatabase = !!keys().DATABASE_URL;

const NOW = new Date("2026-06-15T12:00:00.000Z");
const IN_WINDOW = new Date("2026-06-10T09:00:00.000Z");
const IN_WINDOW_UNPRICED = new Date("2026-06-10T09:05:00.000Z");
const OUTSIDE_WEEK = new Date("2026-06-01T09:00:00.000Z");
const MODEL = "claude-opus-4";
const PHASE = "implementation";

type Seeded = {
  organizationId: string;
  userId: string;
  projectId: string;
  sessionId: string;
  recipientId: string;
};

type AllocationVersions = { contractVersion: number; policyVersion: number };

const CURRENT_VERSIONS: AllocationVersions = {
  contractVersion: ATTRIBUTION_CONTRACT_VERSION,
  policyVersion: SESSION_ALLOCATION_POLICY_VERSION,
};

async function seedOrganization(
  label: string,
  versions: AllocationVersions = CURRENT_VERSIONS
): Promise<Seeded> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id, {
    name: `Project ${label}`,
  });
  const sessionId = await createTestSessionDetail({
    organizationId,
    userId: user.id,
    label,
    sessionTimestamp: OUTSIDE_WEEK,
    lastActivityAt: IN_WINDOW_UNPRICED,
  });
  const recipient = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.DOCUMENT,
        name: `Recipient ${label}`,
        slug: `ISS-${label}`,
        status: DocumentStatus.Draft,
        createdById: user.id,
      },
      select: { id: true },
    })
  );
  await withDb(async (db) => {
    await db.artifact.update({
      where: { id: sessionId },
      data: { projectId },
      select: { id: true },
    });
    await db.agentSessionTokenEvent.createMany({
      data: [
        tokenEvent(sessionId, `${label}-priced`, IN_WINDOW, "0.250000"),
        tokenEvent(sessionId, `${label}-unpriced`, IN_WINDOW_UNPRICED, null),
        tokenEvent(sessionId, `${label}-early`, OUTSIDE_WEEK, "1.000000"),
      ],
    });
    await db.agentSessionActivitySegment.create({
      data: {
        agentSessionId: sessionId,
        phase: PHASE,
        startMs: BigInt(IN_WINDOW.getTime() - 60_000),
        endMs: BigInt(IN_WINDOW.getTime() + 60_000),
        confidence: 0.9,
        evidenceLayers: [],
        classifierVersion: 1,
      },
      select: { id: true },
    });
    await db.agentSessionAllocation.create({
      data: {
        sessionArtifactId: sessionId,
        organizationId,
        contractVersion: versions.contractVersion,
        policyVersion: versions.policyVersion,
        asOf: NOW,
      },
      select: { sessionArtifactId: true },
    });
    await db.agentSessionAllocationShare.createMany({
      data: [
        share(organizationId, sessionId, recipient.id, IN_WINDOW, 300n),
        share(organizationId, sessionId, recipient.id, OUTSIDE_WEEK, 900n),
      ],
    });
  });
  return {
    organizationId,
    userId: user.id,
    projectId,
    sessionId,
    recipientId: recipient.id,
  };
}

function tokenEvent(
  agentSessionId: string,
  externalEventId: string,
  eventCreatedAt: Date,
  estimatedCost: string | null
) {
  return {
    agentSessionId,
    externalEventId,
    model: MODEL,
    inputTokens: 100n,
    outputTokens: 50n,
    cacheReadTokens: 10n,
    cacheWriteTokens: 5n,
    estimatedCost,
    eventCreatedAt,
  };
}

function share(
  organizationId: string,
  sessionArtifactId: string,
  recipientArtifactId: string,
  bucketStart: Date,
  provenTokens: bigint
) {
  return {
    organizationId,
    sessionArtifactId,
    recipientArtifactId,
    bucketStart,
    provenTokens,
    estimatedTokens: 0n,
    asOf: NOW,
  };
}

describe.skipIf(!hasDatabase)("token capitalization report reads", () => {
  it("reads only the caller's organization, inside the selected window", async () => {
    await autoRollbackTransaction(async () => {
      const mine = await seedOrganization("a");
      const theirs = await seedOrganization("b");

      const result = await fetchTokenCapitalization(
        {
          organizationId: mine.organizationId,
          userId: mine.userId,
          scope: InsightsScope.Org,
        },
        InsightsPeriod.Week,
        NOW
      );

      expect(result.windowStart).toBe("2026-06-09T00:00:00.000Z");
      expect(result.windowEnd).toBe("2026-06-16T00:00:00.000Z");
      expect(new Set(result.usage.map((row) => row.sessionId))).toEqual(
        new Set([mine.sessionId])
      );
      expect(
        result.usage
          .map((row) => row.firstEventAt)
          .sort((a, b) => a.localeCompare(b))
      ).toEqual([IN_WINDOW.toISOString(), IN_WINDOW_UNPRICED.toISOString()]);
      expect(result.projects).toEqual([
        { id: mine.projectId, name: "Project a", teamName: null },
      ]);
      expect(result.artifacts.map((artifact) => artifact.id)).toEqual([
        mine.recipientId,
      ]);
      expect(result.sessionArtifacts).toEqual([
        expect.objectContaining({
          sessionId: mine.sessionId,
          artifactId: mine.recipientId,
          provenTokens: 300,
        }),
      ]);
      expect(JSON.stringify(result)).not.toContain(theirs.sessionId);
    });
  });

  it("keeps an unpriced event's cost unknown and resolves a unique phase", async () => {
    await autoRollbackTransaction(async () => {
      const mine = await seedOrganization("c");

      const result = await fetchTokenCapitalization(
        {
          organizationId: mine.organizationId,
          userId: mine.userId,
          scope: InsightsScope.Org,
        },
        InsightsPeriod.Week,
        NOW
      );

      const priced = result.usage.find(
        (row) => row.firstEventAt === IN_WINDOW.toISOString()
      );
      const unpriced = result.usage.find(
        (row) => row.firstEventAt === IN_WINDOW_UNPRICED.toISOString()
      );
      expect(priced).toMatchObject({
        estimatedCostUsd: 0.25,
        phase: PHASE,
        eventCount: 1,
        inputTokens: 100,
        projectId: mine.projectId,
        model: MODEL,
      });
      expect(unpriced).toMatchObject({ estimatedCostUsd: null, phase: null });
    });
  });

  it("widens with the period: the 30-day window includes the earlier event", async () => {
    await autoRollbackTransaction(async () => {
      const mine = await seedOrganization("d");

      const result = await fetchTokenCapitalization(
        {
          organizationId: mine.organizationId,
          userId: mine.userId,
          scope: InsightsScope.Org,
        },
        InsightsPeriod.Month,
        NOW
      );

      expect(result.usage.map((row) => row.firstEventAt)).toContain(
        OUTSIDE_WEEK.toISOString()
      );
      expect(result.usage).toHaveLength(3);
      expect(result.sessionArtifacts).toEqual([
        expect.objectContaining({ provenTokens: 1200 }),
      ]);
    });
  });

  it("capitalizes shares whose allocation is at an older policy version", async () => {
    await autoRollbackTransaction(async () => {
      const mine = await seedOrganization("e", {
        ...CURRENT_VERSIONS,
        policyVersion: SESSION_ALLOCATION_POLICY_VERSION - 1,
      });

      const result = await fetchTokenCapitalization(
        {
          organizationId: mine.organizationId,
          userId: mine.userId,
          scope: InsightsScope.Org,
        },
        InsightsPeriod.Week,
        NOW
      );

      expect(result.usage.length).toBeGreaterThan(0);
      expect(result.sessionArtifacts).toEqual([
        expect.objectContaining({
          sessionId: mine.sessionId,
          artifactId: mine.recipientId,
          provenTokens: 300,
        }),
      ]);
    });
  });

  it("capitalizes shares whose allocation is at another contract version", async () => {
    await autoRollbackTransaction(async () => {
      const mine = await seedOrganization("f", {
        ...CURRENT_VERSIONS,
        contractVersion: ATTRIBUTION_CONTRACT_VERSION - 1,
      });

      const result = await fetchTokenCapitalization(
        {
          organizationId: mine.organizationId,
          userId: mine.userId,
          scope: InsightsScope.Org,
        },
        InsightsPeriod.Week,
        NOW
      );

      expect(result.usage.length).toBeGreaterThan(0);
      expect(result.sessionArtifacts).toEqual([
        expect.objectContaining({
          sessionId: mine.sessionId,
          artifactId: mine.recipientId,
          provenTokens: 300,
        }),
      ]);
    });
  });
});
