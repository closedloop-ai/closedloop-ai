import {
  BranchMetricAvailability,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  ACTIVITY_AT,
  createBranchArtifact,
  createCountedPullRequest,
  linkValidSession,
} from "@/__tests__/support/branches/visible-branch.test-fixtures";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { branchReadService } from "@/app/branches/branch-read-service";
import { insightsService } from "./service";
import { resolvePeriodRange } from "./service/period";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

const NOW = new Date("2026-07-20T12:00:00.000Z");
const DAY = 86_400_000;
const LONG_AGO = new Date("2025-01-01T00:00:00.000Z");
const REPOSITORY = "acme/web";

type Fixture = {
  branch: string;
  eligible: boolean;
  createdAt?: Date;
  number: number;
  mergedAt?: Date;
  closedAt?: Date;
};

const FIXTURES: readonly Fixture[] = [
  fixture("merged-a", 1, { mergedAt: at("2026-07-05") }),
  fixture("merged-b", 2, { mergedAt: at("2026-07-10") }),
  fixture("closed-new", 3, { closedAt: at("2026-07-12") }),
  fixture("closed-old-branch", 4, {
    closedAt: at("2026-07-08"),
    createdAt: LONG_AGO,
  }),
  fixture("closed-stale", 5, { closedAt: at("2026-04-01") }),
  fixture("merged-prior", 6, { mergedAt: at("2026-06-01") }),
  fixture("merged-old", 8, { mergedAt: at("2026-03-01") }),
  fixture("merged-ungated", 7, { mergedAt: at("2026-07-06"), eligible: false }),
];

describeIfDb(
  "Merged PRs and Merge rate — dashboard and Branches card parity",
  () => {
    it("publishes one count and one rate, windowing a closed PR on its own closed_at", async () => {
      const organizationId = await committedOrganizations.create();
      const user = await createTestUser(organizationId);
      await withDb(async (db) => {
        for (const entry of FIXTURES) {
          const branchId = await createBranchArtifact(
            db,
            organizationId,
            entry.branch,
            { firstPushedAt: entry.eligible ? ACTIVITY_AT : null }
          );
          if (entry.createdAt) {
            await db.artifact.update({
              where: { id: branchId },
              data: { createdAt: entry.createdAt },
              select: { id: true },
            });
          }
          await linkValidSession(
            db,
            organizationId,
            branchId,
            entry.branch,
            user.id
          );
          await createCountedPullRequest(db, organizationId, branchId, {
            number: entry.number,
            repositoryFullName: REPOSITORY,
            additions: 10,
            deletions: 0,
            ...(entry.mergedAt ? { mergedAt: entry.mergedAt } : {}),
            ...(entry.closedAt ? { closedAt: entry.closedAt } : {}),
          });
        }
      });

      const range = resolvePeriodRange(InsightsPeriod.Month, NOW);
      await drainUntilQuiescent();
      const dashboard = await insightsService.getDelivery(
        { organizationId, userId: user.id, scope: InsightsScope.Org },
        InsightsPeriod.Month,
        NOW
      );
      const card = await branchReadService.getBranchAnalytics(organizationId, {
        limit: 50,
        offset: 0,
        startDate: range.start,
        endDate: range.end,
      });

      expect(kpiValue(dashboard.kpis, "merged")).toBe(2);
      expect(kpiValue(dashboard.kpis, "mergedCount")).toBe(2);
      expect(kpiValue(dashboard.kpis, "merge-rate")).toBe(50);
      expect(complete(card.canonicalMetrics?.mergeRatePct.current)).toBe(50);
      expect(kpiValue(dashboard.kpis, "merge-rate")).toBe(
        card.canonicalMetrics?.mergeRatePct.current.value
      );

      expect(dashboard.kpis.find((kpi) => kpi.key === "merged")?.deltaPct).toBe(
        100
      );
      expect(dashboard.charts.prByState).toEqual([
        expect.objectContaining({ value: 2 }),
      ]);
    });
  }
);

function fixture(
  branch: string,
  number: number,
  overrides: Partial<Fixture>
): Fixture {
  return { branch, eligible: true, number, ...overrides };
}

function at(day: string): Date {
  return new Date(new Date(`${day}T00:00:00.000Z`).getTime() + DAY / 2);
}

function kpiValue(
  kpis: readonly { key: string; value: number | null }[],
  key: string
): number | null | undefined {
  return kpis.find((kpi) => kpi.key === key)?.value;
}

function complete(result: BranchMetricResult<number> | undefined) {
  return result?.state === BranchMetricAvailability.Complete
    ? result.value
    : null;
}
