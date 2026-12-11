import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  buildEvent,
  SEEDED_SYNCED_AT,
  seedBranch,
  seedTokenEvents,
} from "@/__tests__/support/branches/branch-analytics-rollup.test-fixtures";
import {
  autoRollbackTransactionJoining,
  createTestOrganization,
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import { refreshBranchAnalyticsRollupBatch } from "@/app/branches/branch-analytics-rollup";
import { BranchAnalyticsRollupState } from "@/app/branches/branch-analytics-rollup-contract";

const joinAmbientTransaction = autoRollbackTransactionJoining(
  "convergence is observed through what each run WROTE, which is visible inside one transaction; the per-batch commit boundary and its timeout are explicitly not pinned here, as this file's header already states, and are pinned nowhere else either"
);

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const BATCH_SESSION_LIMIT = 3;
const LARGE_TENANT_SESSION_COUNT = 7;
const QUIET_TENANT_SESSION_COUNT = 2;

const FIRST_RUN_AT = new Date("2026-08-01T12:00:00.000Z");
const SECOND_RUN_AT = new Date("2026-08-01T12:05:00.000Z");
const THIRD_RUN_AT = new Date("2026-08-01T12:10:00.000Z");
const EVENT_AT = new Date("2026-08-01T11:00:00.000Z");
const SEEDED_POPULATION_TX_TIMEOUT_MS = 25_000;

describeIfDb(
  "Branch analytics rollup convergence across runs (ISS-10817)",
  () => {
    it("advances to sessions the previous run did not reach, and stops re-selecting the ones it materialized", async () => {
      await joinAmbientTransaction(
        async () => {
          const tenant = await seedTenant(
            "iss10817-large",
            LARGE_TENANT_SESSION_COUNT
          );

          const first = await refreshBranchAnalyticsRollupBatch({
            organizationId: tenant.organizationId,
            sessionLimit: BATCH_SESSION_LIMIT,
            now: FIRST_RUN_AT,
          });
          const afterFirst = await materializedSessionIds(
            tenant.organizationId
          );

          expect(first.sessionsRefreshed).toBe(BATCH_SESSION_LIMIT);
          expect(afterFirst).toHaveLength(BATCH_SESSION_LIMIT);
          expect(first.complete).toBe(false);
          const stateAfterFirst = await rollupState(tenant.organizationId);
          expect(stateAfterFirst?.state).toBe(
            BranchAnalyticsRollupState.Pending
          );
          expect(stateAfterFirst?.backfillCompletedAt).toBeNull();

          const second = await refreshBranchAnalyticsRollupBatch({
            organizationId: tenant.organizationId,
            sessionLimit: BATCH_SESSION_LIMIT,
            now: SECOND_RUN_AT,
          });
          const afterSecond = await materializedSessionIds(
            tenant.organizationId
          );

          expect(second.sessionsRefreshed).toBe(BATCH_SESSION_LIMIT);
          const secondRunSessions = afterSecond.filter(
            (id) => !afterFirst.includes(id)
          );
          expect(secondRunSessions).toHaveLength(BATCH_SESSION_LIMIT);
          expect(afterSecond).toHaveLength(BATCH_SESSION_LIMIT * 2);

          const third = await refreshBranchAnalyticsRollupBatch({
            organizationId: tenant.organizationId,
            sessionLimit: BATCH_SESSION_LIMIT,
            now: THIRD_RUN_AT,
          });
          const afterThird = await materializedSessionIds(
            tenant.organizationId
          );

          expect(third.sessionsRefreshed).toBe(
            LARGE_TENANT_SESSION_COUNT - BATCH_SESSION_LIMIT * 2
          );
          expect(third.complete).toBe(true);
          expect(new Set(afterThird)).toEqual(new Set(tenant.sessionIds));
        },
        { timeout: SEEDED_POPULATION_TX_TIMEOUT_MS }
      );
    });

    it("scopes each organization's refresh to its own sessions while a larger one is mid-drain", async () => {
      await joinAmbientTransaction(
        async () => {
          const large = await seedTenant(
            "iss10817-busy",
            LARGE_TENANT_SESSION_COUNT
          );
          const quiet = await seedTenant(
            "iss10817-quiet",
            QUIET_TENANT_SESSION_COUNT
          );

          await refreshBranchAnalyticsRollupBatch({
            organizationId: large.organizationId,
            sessionLimit: BATCH_SESSION_LIMIT,
            now: FIRST_RUN_AT,
          });
          const quietSummary = await refreshBranchAnalyticsRollupBatch({
            organizationId: quiet.organizationId,
            sessionLimit: BATCH_SESSION_LIMIT,
            now: FIRST_RUN_AT,
          });

          expect(quietSummary.sessionsRefreshed).toBe(
            QUIET_TENANT_SESSION_COUNT
          );
          expect(quietSummary.complete).toBe(true);
          expect(
            new Set(await materializedSessionIds(quiet.organizationId))
          ).toEqual(new Set(quiet.sessionIds));

          const largeMaterialized = await materializedSessionIds(
            large.organizationId
          );
          expect(largeMaterialized).toHaveLength(BATCH_SESSION_LIMIT);
          for (const sessionId of largeMaterialized) {
            expect(large.sessionIds).toContain(sessionId);
          }
        },
        { timeout: SEEDED_POPULATION_TX_TIMEOUT_MS }
      );
    });
  }
);

type SeededTenant = {
  organizationId: string;
  sessionIds: string[];
};

async function seedTenant(
  label: string,
  sessionCount: number
): Promise<SeededTenant> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const branchArtifactId = await seedBranch(organizationId, label);
  const sessionIds: string[] = [];
  for (let index = 0; index < sessionCount; index += 1) {
    const sessionArtifactId = await linkValidSessionToBranch({
      organizationId,
      userId: user.id,
      branchArtifactId,
      label: `${label}-${index}`,
      lastSyncedAt: SEEDED_SYNCED_AT,
    });
    await seedTokenEvents(sessionArtifactId, [
      buildEvent({
        suffix: `${label}-${index}`,
        inputTokens: 10,
        outputTokens: 20,
        estimatedCost: 1,
        eventCreatedAt: EVENT_AT,
      }),
    ]);
    sessionIds.push(sessionArtifactId);
  }
  return { organizationId, sessionIds };
}

async function materializedSessionIds(
  organizationId: string
): Promise<string[]> {
  const rows = await withDb((db) =>
    db.branchAnalyticsSessionRollup.findMany({
      where: { organizationId },
      select: { sessionArtifactId: true },
      distinct: ["sessionArtifactId"],
    })
  );
  return rows.map((row) => row.sessionArtifactId);
}

function rollupState(organizationId: string) {
  return withDb((db) =>
    db.branchAnalyticsRollupState.findUnique({
      where: { organizationId },
      select: { state: true, backfillCompletedAt: true },
    })
  );
}
