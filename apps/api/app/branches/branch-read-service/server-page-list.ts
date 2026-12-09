import type {
  BranchListResponse,
  BranchTagPermissions,
} from "@repo/api/src/types/branch";
import { BranchViewerScope } from "@repo/api/src/types/branch";
import {
  BranchListCohortScope,
  branchListCohortKey,
} from "@repo/api/src/types/branch-list-cohort";
import { BranchListCapability } from "@repo/api/src/types/branch-list-contract";
import {
  type BranchStatusOrdering,
  DEFAULT_BRANCH_STATUS_ORDERING,
} from "@repo/api/src/types/branch-status-order";
import type { PrismaClient } from "@repo/database";
import {
  RequestPhase,
  timeRequestPhase,
} from "@/lib/observability/request-span-attribution";
import { buildBranchLastActiveCohort } from "../branch-last-active-cohort";
import {
  BranchLastActiveScanScope,
  reportImpossibleBranchLastActiveInstants,
} from "../branch-last-active-instant-report";
import type { BranchListEnrichmentDomain } from "../branch-list-enrichment";
import {
  attachBranchListPageCostMetadata,
  projectBranchListRows,
  sliceBranchListMetadata,
} from "../branch-list-projection";
import type { BranchListQuery } from "../branch-list-query";
import { readBranchServerPageFromSql } from "../branch-list-sql/branch-server-page-read";
import { toBranchServerPageQuery } from "../branch-server-page-query";
import { getBranchRowsById } from "./persisted-row-read";

export type BranchReadClient = Pick<
  PrismaClient,
  | "$queryRaw"
  | "agentSessionActivitySegment"
  | "agentSessionTokenEvent"
  | "artifact"
  | "artifactLink"
  | "branchDetail"
  | "branchFileChange"
  | "branchPushContribution"
  | "comment"
  | "commentThread"
  | "commitDetail"
  | "gitHubCommentProjection"
  | "gitHubUserConnection"
  | "externalCommentAuthor"
  | "pullRequestDetail"
  | "sessionDetail"
  | "user"
>;

export async function listServerPageBranches(
  db: BranchReadClient,
  organizationId: string,
  tagPermissions: BranchTagPermissions | undefined,
  query: BranchListQuery,
  evaluationNow: Date,
  enrichment: BranchListEnrichmentDomain,
  statusOrdering: BranchStatusOrdering = DEFAULT_BRANCH_STATUS_ORDERING
): Promise<BranchListResponse> {
  const snapshotQuery = { ...query, evaluationNow };
  const serverQuery = toBranchServerPageQuery(snapshotQuery);
  const snapshot = await readBranchServerPageFromSql(
    db,
    organizationId,
    snapshotQuery,
    serverQuery,
    evaluationNow,
    statusOrdering
  );
  return timeRequestPhase(RequestPhase.Hydration, async () => {
    const rows = await getBranchRowsById(
      db,
      organizationId,
      snapshot.pageIds,
      evaluationNow
    );
    const projected = await projectBranchListRows(
      db,
      organizationId,
      rows,
      snapshotQuery,
      tagPermissions,
      { includeAttributedCost: false, enrichment }
    );
    const pageCostMetadata = await attachBranchListPageCostMetadata(
      db,
      organizationId,
      projected,
      projected.items,
      enrichment
    );
    reportImpossibleBranchLastActiveInstants({
      rows: pageCostMetadata.items,
      nowIso: evaluationNow.toISOString(),
      organizationId,
      scanScope: BranchLastActiveScanScope.Page,
    });
    return {
      items: pageCostMetadata.items,
      total: snapshot.total,
      facets: snapshot.facets,
      pageInfo: {
        capability: BranchListCapability.ServerPaginationV1,
        limit: serverQuery.limit,
        offset: snapshot.repairedOffset,
        requestedOffset: serverQuery.offset,
        now: evaluationNow.toISOString(),
      },
      viewerScope: BranchViewerScope.Organization,
      hasMore:
        snapshot.repairedOffset + pageCostMetadata.items.length <
        snapshot.total,
      lastActiveCohort: buildBranchLastActiveCohort(
        {
          scope: BranchListCohortScope.RequestFilters,
          cohortKey: branchListCohortKey(snapshotQuery),
          evaluationNow,
          total: snapshot.total,
          retainedUnavailable: snapshot.retainedUnavailableCount,
        },
        { organizationId }
      ),
      ...sliceBranchListMetadata(projected, pageCostMetadata.items),
      ...(pageCostMetadata.sessionBranchCount
        ? { sessionBranchCount: pageCostMetadata.sessionBranchCount }
        : {}),
    };
  });
}
