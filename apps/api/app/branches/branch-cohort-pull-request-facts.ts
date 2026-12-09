import { Prisma } from "@repo/database";
import { resolveCanonicalBranchMetricWindows } from "@repo/lib/branches/branch-list-metric-projection";
import {
  type BranchMetricPullRequestFacts,
  branchMetricFactWindows,
  branchMetricWindowKey,
} from "@repo/lib/branches/branch-pull-request-metrics";
import { readPullRequestMetricFacts } from "./branch-pull-request-window-metrics";

export function readCohortPullRequestFacts(
  organizationId: string,
  branchIds: readonly string[],
  query: { startDate?: Date; endDate?: Date },
  now: Date
): Promise<BranchMetricPullRequestFacts> {
  const windows = branchMetricFactWindows(
    resolveCanonicalBranchMetricWindows({ ...query, now })
  );
  return readPullRequestMetricFacts(
    organizationId,
    Prisma.sql`SELECT unnest(${[...branchIds]}::uuid[])`,
    windows.map((window) => ({ key: branchMetricWindowKey(window), ...window }))
  );
}
