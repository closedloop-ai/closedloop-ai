import { BranchViewerScope } from "@repo/api/src/types/branch";
import { isValidCloudBranchId } from "@repo/api/src/types/branch-id";
import type { BranchTraceResponse } from "@repo/api/src/types/branch-trace";
import { withDb } from "@repo/database";
import type { BranchTraceQuery } from "../branch-list-query";
import { branchHasCloudEligibility } from "../branch-stored-gate-sql";
import { branchTraceService } from "../branch-trace-service";
import { readCachedBranchTrace } from "./branch-trace-cache";
import { findBranchArtifact } from "./persisted-row-read";
import { pageTrace } from "./trace-page-slice";

export async function readCloudBranchTrace(
  organizationId: string,
  branchId: string,
  query: BranchTraceQuery,
  signal?: AbortSignal
): Promise<BranchTraceResponse | null> {
  if (!isValidCloudBranchId(branchId)) {
    return null;
  }
  const qualifyingSessions = await withDb(async (db) => {
    const row = await findBranchArtifact(db, organizationId, branchId);
    if (!row) {
      return null;
    }
    return branchTraceService.findQualifyingBranchTraceSessions(
      db,
      organizationId,
      branchId
    );
  });
  if (qualifyingSessions === null) {
    return null;
  }
  const { trace, version } = await readCachedBranchTrace(
    organizationId,
    branchId,
    qualifyingSessions,
    () =>
      branchTraceService.buildCompleteBranchTrace(
        organizationId,
        qualifyingSessions,
        signal
      ),
    signal
  );
  const remainsEligible = await withDb((db) =>
    branchHasCloudEligibility(db, organizationId, branchId)
  );
  if (!remainsEligible) {
    return null;
  }
  return {
    branchId,
    viewerScope: BranchViewerScope.Organization,
    ...pageTrace(trace, version, query),
  };
}
