import { buildBranchAnalyticsResult } from "../../src/main/branch/branch-analytics-builder.js";
import type { readCanonicalBranchMetricEventRows } from "../../src/main/branch/branch-metric-event-read.js";
import {
  readBranchAnalyticsActivitySegmentRows,
  readBranchAnalyticsLifecycleEventRows,
} from "../../src/main/database/branch-analytics-phase-evidence.js";
import {
  readBranchAnalyticsTokenRows,
  type readBranchUsageEventRows,
  readLocalBranchCommitRows,
  readLocalBranchLinkRows,
  readLocalBranchPrRows,
} from "../../src/main/database/branch-reads.js";
import type { SharedBranchesQuery } from "../../src/shared/shared-branches-contract.js";
import type { withAcDb } from "../branch-reads-ac-test-helpers.js";

export type BranchAnalyticsProjectionFixture = {
  db: Parameters<Parameters<typeof withAcDb>[0]>[0];
  request: SharedBranchesQuery;
  boundary: Date;
};

export async function projectWithRows(
  fixture: BranchAnalyticsProjectionFixture,
  rows: Awaited<ReturnType<typeof readBranchUsageEventRows>>
) {
  const activitySegments = await readBranchAnalyticsActivitySegmentRows(
    fixture.db.prisma
  );
  return projectWithMetricRead(fixture, {
    rows,
    requestBoundary: fixture.boundary,
    activitySegments,
  });
}

export async function projectWithMetricRead(
  fixture: BranchAnalyticsProjectionFixture,
  metricEventRead: Awaited<
    ReturnType<typeof readCanonicalBranchMetricEventRows>
  >
) {
  const [linkRows, prRows, commitRows, usageTokenRows, lifecycleEvidence] =
    await Promise.all([
      readLocalBranchLinkRows(fixture.db.prisma),
      readLocalBranchPrRows(fixture.db.prisma),
      readLocalBranchCommitRows(fixture.db.prisma),
      readBranchAnalyticsTokenRows(fixture.db.prisma),
      readBranchAnalyticsLifecycleEventRows(fixture.db.prisma),
    ]);
  const activityRows = await fixture.db.readBranchCanonicalActivityRows({
    branchKeys: linkRows.map(({ repoFullName, branchName }) => ({
      repoFullName,
      branchName,
    })),
  });
  return buildBranchAnalyticsResult(
    fixture.db.prisma,
    linkRows,
    prRows,
    commitRows,
    activityRows,
    usageTokenRows,
    fixture.request,
    metricEventRead,
    metricEventRead.activitySegments,
    lifecycleEvidence
  );
}
