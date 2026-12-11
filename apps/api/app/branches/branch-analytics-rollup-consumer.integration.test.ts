import { BranchPushSource, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchParticipationKind,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { SEEDED_SYNCED_AT } from "@/__tests__/support/branches/branch-analytics-rollup.test-fixtures";
import {
  autoRollbackTransactionJoining,
  createTestOrganization,
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import {
  readMaterializedBranchEventAggregates,
  refreshBranchAnalyticsRollupBatch,
} from "@/app/branches/branch-analytics-rollup";
import { BranchAnalyticsRollupReadStatus } from "@/app/branches/branch-analytics-rollup-contract";
import {
  type LinkedSession,
  readSessionUsageLinks,
} from "@/app/branches/branch-read-service/session-usage-link-read";
import { resolveSessionEventEvidence } from "@/app/branches/branch-session-cost-evidence";

const joinAmbientTransaction = autoRollbackTransactionJoining(
  "these cases pin what the shipping caller receives — dedupe, coverage, truncation — not the per-batch commit boundary or its timeout, which have no committed-fixture coverage anywhere yet"
);

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const REFRESH_AT = new Date(Date.now() - 5 * 60 * 1000);
const RECEIVED_BEFORE_CUTOFF = new Date(REFRESH_AT.getTime() - 60 * 1000);
const RECEIVED_AFTER_CUTOFF = new Date(REFRESH_AT.getTime() + 60 * 1000);

const FIRST_EVENT = {
  suffix: "first",
  inputTokens: 120,
  outputTokens: 60,
  cacheReadTokens: 12,
  cacheWriteTokens: 6,
  estimatedCost: 1.5,
  eventCreatedAt: new Date(REFRESH_AT.getTime() - 3 * 60 * 1000),
};
const SECOND_EVENT = {
  suffix: "second",
  inputTokens: 80,
  outputTokens: 40,
  cacheReadTokens: 8,
  cacheWriteTokens: 4,
  estimatedCost: 0.75,
  eventCreatedAt: new Date(REFRESH_AT.getTime() - 2 * 60 * 1000),
};
const LATE_ARRIVAL_EVENT = {
  suffix: "late-arrival",
  inputTokens: 7,
  outputTokens: 3,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  estimatedCost: 0.5,
  eventCreatedAt: new Date(REFRESH_AT.getTime() - 60 * 1000),
  createdAt: RECEIVED_AFTER_CUTOFF,
};

const IN_SCOPE_COST = 2.25;
const LIFETIME_COST_WITH_LATE_ARRIVAL = 2.75;

describeIfDb(
  "branch analytics rollup through the shipping caller (ISS-9919)",
  () => {
    it("serves the rollup to resolveSessionEventEvidence with no injected clock", async () => {
      await joinAmbientTransaction(async () => {
        const seed = await seedLinkedBranchSession({
          label: "shipping-shape",
          events: [FIRST_EVENT, SECOND_EVENT],
        });

        await refreshBranchAnalyticsRollupBatch({
          organizationId: seed.organizationId,
          now: REFRESH_AT,
        });

        const materialized = await withDb((db) =>
          readMaterializedBranchEventAggregates(
            db,
            seed.organizationId,
            [seed.sessionArtifactId],
            undefined
          )
        );
        expect(materialized.status).toBe(
          BranchAnalyticsRollupReadStatus.Available
        );

        const evidence = await resolveEvidenceThroughProductionReaders(seed);

        expect(evidence.contributions).toHaveLength(2);
        expect(evidence.contributions).toEqual(
          expect.arrayContaining([
            { fallbackSubtotalUsd: FIRST_EVENT.estimatedCost },
            { fallbackSubtotalUsd: SECOND_EVENT.estimatedCost },
          ])
        );
        expect(
          evidence.contributions.some(
            (contribution) => contribution.coverageIncomplete
          )
        ).toBe(false);
      });
    });

    it("reports coverage incomplete rather than a short subtotal when an event arrived after the cutoff", async () => {
      await joinAmbientTransaction(async () => {
        const seed = await seedLinkedBranchSession({
          label: "late-arrival",
          events: [FIRST_EVENT, SECOND_EVENT, LATE_ARRIVAL_EVENT],
          lifetimeEstimatedCost: LIFETIME_COST_WITH_LATE_ARRIVAL,
        });

        await refreshBranchAnalyticsRollupBatch({
          organizationId: seed.organizationId,
          now: REFRESH_AT,
        });

        const evidence = await resolveEvidenceThroughProductionReaders(seed);

        expect(evidence.contributions).toEqual([
          {
            coverageIncomplete: true,
            fallbackSubtotalUsd: LIFETIME_COST_WITH_LATE_ARRIVAL,
          },
        ]);
      });
    });

    it("queues a session linked to two branches once and counts each event once", async () => {
      await joinAmbientTransaction(async () => {
        const seed = await seedLinkedBranchSession({
          label: "two-branches",
          events: [FIRST_EVENT, SECOND_EVENT],
        });
        const secondBranchArtifactId = await seedBranch(
          seed.organizationId,
          "two-branches-second"
        );
        await linkSessionToBranch(
          seed.organizationId,
          seed.sessionArtifactId,
          secondBranchArtifactId,
          SessionArtifactLinkKind.SessionBranch
        );

        const summary = await refreshBranchAnalyticsRollupBatch({
          organizationId: seed.organizationId,
          sessionLimit: 2,
          now: REFRESH_AT,
        });

        expect(summary.complete).toBe(true);
        expect(summary.sessionsRefreshed).toBe(1);

        const rollups = await readRollupRows(seed.organizationId);
        expect(new Set(rollups.map((row) => row.branchArtifactId))).toEqual(
          new Set([seed.branchArtifactId, secondBranchArtifactId])
        );
        const rows = await readAvailableAggregates(seed.organizationId, [
          seed.sessionArtifactId,
        ]);
        expect(rows).toHaveLength(1);
        expect(Number(rows[0]?.eventCount)).toBe(2);
        expect(Number(rows[0]?.sumInputTokens)).toBe(
          FIRST_EVENT.inputTokens + SECOND_EVENT.inputTokens
        );
        expect(Number(rows[0]?.sumEstimatedCost)).toBe(IN_SCOPE_COST);
      });
    });

    it("reports the batch incomplete when the page really did truncate a backlog", async () => {
      await joinAmbientTransaction(async () => {
        const seed = await seedLinkedBranchSession({
          label: "truncated-page",
          events: [FIRST_EVENT],
        });
        const secondSessionArtifactId = await linkValidSessionToBranch({
          organizationId: seed.organizationId,
          userId: seed.userId,
          branchArtifactId: seed.branchArtifactId,
          label: "truncated-page-second",
          linkKind: SessionArtifactLinkKind.SessionPr,
          lastSyncedAt: SEEDED_SYNCED_AT,
        });
        await seedTokenEvents(secondSessionArtifactId, [SECOND_EVENT]);

        const summary = await refreshBranchAnalyticsRollupBatch({
          organizationId: seed.organizationId,
          sessionLimit: 1,
          now: REFRESH_AT,
        });

        expect(summary.complete).toBe(false);
        expect(summary.sessionsRefreshed).toBe(1);
      });
    });
  }
);

type SeededEvent = {
  suffix: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
  eventCreatedAt: Date;
  createdAt?: Date;
};

type SeededBranchSession = {
  organizationId: string;
  userId: string;
  branchArtifactId: string;
  sessionArtifactId: string;
};

async function seedLinkedBranchSession(input: {
  label: string;
  events: readonly SeededEvent[];
  lifetimeEstimatedCost?: number;
}): Promise<SeededBranchSession> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const branchArtifactId = await seedBranch(organizationId, input.label);
  const sessionArtifactId = await linkValidSessionToBranch({
    organizationId,
    userId: user.id,
    branchArtifactId,
    label: input.label,
    linkKind: SessionArtifactLinkKind.SessionPr,
    cost: {
      estimatedCost:
        input.lifetimeEstimatedCost ?? sumOf(input.events, "estimatedCost"),
    },
    lastSyncedAt: SEEDED_SYNCED_AT,
  });
  await seedTokenEvents(sessionArtifactId, input.events);
  await withDb((db) =>
    db.sessionDetail.update({
      where: { artifactId: sessionArtifactId },
      data: {
        inputTokens: BigInt(sumOf(input.events, "inputTokens")),
        outputTokens: BigInt(sumOf(input.events, "outputTokens")),
        cacheReadTokens: BigInt(sumOf(input.events, "cacheReadTokens")),
        cacheWriteTokens: BigInt(sumOf(input.events, "cacheWriteTokens")),
      },
      select: { artifactId: true },
    })
  );
  return {
    organizationId,
    userId: user.id,
    branchArtifactId,
    sessionArtifactId,
  };
}

function seedBranch(organizationId: string, label: string): Promise<string> {
  return withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: `iss9919-${label}`,
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId,
        repositoryFullName: "closedloop-ai/closedloop-ai",
        branchName: `iss9919-${label}`,
        firstPushedAt: RECEIVED_BEFORE_CUTOFF,
        pushSource: BranchPushSource.Session,
        lastActivityAt: RECEIVED_BEFORE_CUTOFF,
      },
      select: { artifactId: true },
    });
    return artifact.id;
  });
}

async function linkSessionToBranch(
  organizationId: string,
  sessionArtifactId: string,
  branchArtifactId: string,
  linkKind: SessionArtifactLinkKind
): Promise<void> {
  await withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId,
        sourceId: sessionArtifactId,
        targetId: branchArtifactId,
        linkType: LinkType.RelatesTo,
        branchParticipation: BranchParticipationKind.Wrote,
        metadata: { linkKind },
      },
    })
  );
}

async function seedTokenEvents(
  sessionArtifactId: string,
  events: readonly SeededEvent[]
): Promise<void> {
  await withDb((db) =>
    db.agentSessionTokenEvent.createMany({
      data: events.map((event) => ({
        agentSessionId: sessionArtifactId,
        externalEventId: `iss9919-${sessionArtifactId}-${event.suffix}`,
        model: "claude-opus-5",
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
        cacheReadTokens: event.cacheReadTokens,
        cacheWriteTokens: event.cacheWriteTokens,
        estimatedCost: event.estimatedCost,
        eventCreatedAt: event.eventCreatedAt,
        createdAt: event.createdAt ?? RECEIVED_BEFORE_CUTOFF,
      })),
    })
  );
}

async function resolveEvidenceThroughProductionReaders(
  seed: SeededBranchSession
) {
  const sessions = await withDb(async (db) => {
    const links = await readSessionUsageLinks(
      db,
      seed.organizationId,
      [seed.branchArtifactId],
      { includeReviewedIdentityEvidence: false }
    );
    return links.flatMap<LinkedSession>((link) =>
      link.source.session ? [link.source.session] : []
    );
  });
  if (sessions.length !== 1) {
    throw new Error(
      `expected the production link reader to return exactly one linked session, got ${sessions.length}`
    );
  }
  return await withDb((db) =>
    resolveSessionEventEvidence(db, seed.organizationId, sessions, undefined, {
      includeCostEvidence: true,
    })
  );
}

function readRollupRows(organizationId: string) {
  return withDb((db) =>
    db.branchAnalyticsSessionRollup.findMany({
      where: { organizationId },
      orderBy: [{ sessionArtifactId: "asc" }, { branchArtifactId: "asc" }],
    })
  );
}

async function readAvailableAggregates(
  organizationId: string,
  sessionIds: readonly string[]
) {
  const result = await withDb((db) =>
    readMaterializedBranchEventAggregates(
      db,
      organizationId,
      sessionIds,
      undefined
    )
  );
  if (result.status !== BranchAnalyticsRollupReadStatus.Available) {
    throw new Error(
      `expected an available rollup read, got unavailable: ${result.reason}`
    );
  }
  return result.rows;
}

function sumOf(
  events: readonly SeededEvent[],
  key:
    | "inputTokens"
    | "outputTokens"
    | "cacheReadTokens"
    | "cacheWriteTokens"
    | "estimatedCost"
): number {
  return events.reduce((total, event) => total + event[key], 0);
}
