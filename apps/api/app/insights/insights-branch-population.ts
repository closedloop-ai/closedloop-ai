import { insightsPeriodDays } from "@closedloop-ai/loops-api/insights";
import { branchCoverageBuckets } from "@closedloop-ai/loops-api/insights-branch-coverage";
import { stableUtcListWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import type {
  CategoryBucket,
  DonutSlice,
  InsightsPeriod,
} from "@repo/api/src/types/insights";
import { ChecksStatus, type Prisma, withDb } from "@repo/database";
import { getBranchCandidateIds } from "@/app/branches/branch-candidate-read";
import {
  branchHasAnyPullRequestWhere,
  branchHasNoPullRequestWhere,
} from "@/app/branches/branch-canonical-pull-request";

export type DashboardBranchPopulationWindow = {
  period: InsightsPeriod;
  now: Date;
};

export function readDashboardBranchPopulationIds(
  organizationId: string,
  window: DashboardBranchPopulationWindow
): Promise<string[]> {
  const bounds = stableUtcListWindow(
    insightsPeriodDays(window.period),
    window.now
  );
  return readBranchListPopulationIds(organizationId, {
    evaluationNow: window.now,
    ...(bounds.startDate ? { startDate: new Date(bounds.startDate) } : {}),
    ...(bounds.endDate ? { endDate: new Date(bounds.endDate) } : {}),
  });
}

export async function readBranchListPopulationIds(
  organizationId: string,
  window: { startDate?: Date; endDate?: Date; evaluationNow: Date }
): Promise<string[]> {
  return await withDb((db) =>
    getBranchCandidateIds(db, organizationId, {
      limit: 1,
      offset: 0,
      ...window,
    })
  );
}

export async function fetchCheckStatusBuckets(
  organizationId: string,
  populationIds: readonly string[]
): Promise<DonutSlice[]> {
  const counts = new Map<ChecksStatus, number>();
  await withDb(async (db) => {
    for (const ids of chunkIds(populationIds)) {
      const rows = await db.branchDetail.groupBy({
        by: ["checksStatus"],
        where: { organizationId, artifactId: { in: ids } },
        _count: { _all: true },
      });
      for (const row of rows) {
        counts.set(
          row.checksStatus,
          (counts.get(row.checksStatus) ?? 0) + row._count._all
        );
      }
    }
  });
  return [...counts].map(([status, value]) => ({
    key: status,
    label: CHECK_STATUS_LABELS[status],
    value,
  }));
}

export async function fetchBranchesWithoutPrBuckets(
  populationIds: readonly string[],
  artifactScope: Prisma.ArtifactWhereInput
): Promise<CategoryBucket[]> {
  let withPr = 0;
  let withoutPr = 0;
  await withDb(async (db) => {
    for (const ids of chunkIds(populationIds)) {
      const [chunkWithPr, chunkWithoutPr] = await Promise.all([
        db.branchDetail.count({
          where: {
            artifactId: { in: ids },
            artifact: artifactScope,
            AND: [branchHasAnyPullRequestWhere()],
          },
        }),
        db.branchDetail.count({
          where: {
            artifactId: { in: ids },
            artifact: artifactScope,
            AND: [branchHasNoPullRequestWhere()],
          },
        }),
      ]);
      withPr += chunkWithPr;
      withoutPr += chunkWithoutPr;
    }
  });
  return branchCoverageBuckets(withPr, withoutPr);
}

const CHECK_STATUS_LABELS: Record<ChecksStatus, string> = {
  [ChecksStatus.PASSING]: "Passing",
  [ChecksStatus.FAILING]: "Failing",
  [ChecksStatus.PENDING]: "Running",
  [ChecksStatus.UNKNOWN]: "Unknown",
};

const DASHBOARD_BRANCH_POPULATION_CHUNK_SIZE = 5000;

function chunkIds(ids: readonly string[]): string[][] {
  const chunks: string[][] = [];
  for (
    let offset = 0;
    offset < ids.length;
    offset += DASHBOARD_BRANCH_POPULATION_CHUNK_SIZE
  ) {
    chunks.push(
      ids.slice(offset, offset + DASHBOARD_BRANCH_POPULATION_CHUNK_SIZE)
    );
  }
  return chunks;
}
