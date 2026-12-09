import "server-only";

import type { ArtifactLinkBranchMeasurements } from "@repo/api/src/types/artifact";
import {
  ArtifactType,
  type BranchDetail,
  Prisma,
  withDb,
} from "@repo/database";
import type { LimitFunction } from "p-limit";
import { readBranchPullRequestSummaries } from "@/app/branches/branch-canonical-pull-request-cloud";
import { currentFileTotals, resolveDetailLoc } from "@/app/branches/branch-loc";
import {
  EMPTY_BRANCH_FILE_CHANGE_TOTALS,
  getBranchFileChangeTotals,
} from "@/app/branches/branch-read-service/file-change-totals-read";
import { groupByBranch } from "@/app/branches/branch-read-service/page-comment-evidence";
import {
  type BranchStoredCheckOutcomeCount,
  type BranchStoredCheckWindowCounts,
  projectSelectedPullRequestCheckCounts,
} from "@/app/branches/branch-read-service/selected-pull-request-checks-projection";
import { BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT } from "@/app/branches/branch-stored-checks-select";
import { selectLinkedBranchPullRequest } from "@/app/branches/linked-branch-selected-pull-request";
import { chunksOf } from "@/lib/chunks-of";
import { mapWithDbConcurrency } from "@/lib/db-fanout";

const MEASUREMENT_ID_CHUNK_SIZE = 50;

export type BranchMeasurementEndpoint = {
  id: string;
  organizationId: string;
  type: string;
  branch: Pick<
    BranchDetail,
    | "repositoryId"
    | "repositoryFullName"
    | "headSha"
    | "fileCacheHeadSha"
    | "fileCacheCapped"
    | "checksDetailHeadSha"
    | "checksDetailTotalCount"
    | "checksDetailTruncated"
    | "checksDetailProviderState"
    | "checksDetailUnavailableReason"
    | "checksDetailUpdatedAt"
  >;
};

export async function readBranchEndpointMeasurements(
  organizationId: string,
  endpoints: readonly BranchMeasurementEndpoint[],
  limiter?: LimitFunction
): Promise<Map<string, ArtifactLinkBranchMeasurements>> {
  const measured = endpoints.filter(
    (endpoint) =>
      endpoint.organizationId === organizationId &&
      endpoint.type === ArtifactType.BRANCH
  );
  if (measured.length === 0) {
    return new Map();
  }
  const chunks = await mapWithDbConcurrency(
    chunksOf(measured, MEASUREMENT_ID_CHUNK_SIZE),
    (chunk) => readMeasurementChunk(organizationId, chunk),
    limiter
  );
  return new Map(chunks.flatMap((chunk) => [...chunk]));
}

async function readMeasurementChunk(
  organizationId: string,
  endpoints: readonly BranchMeasurementEndpoint[]
): Promise<Map<string, ArtifactLinkBranchMeasurements>> {
  const ids = endpoints.map((endpoint) => endpoint.id);
  const repositoryIds = [
    ...new Set(
      endpoints.flatMap((endpoint) =>
        endpoint.branch.repositoryId ? [endpoint.branch.repositoryId] : []
      )
    ),
  ];
  const [fileTotalsById, pullRequests, repositories, checkWindows] =
    await Promise.all([
      withDb((db) => getBranchFileChangeTotals(db, organizationId, ids)),
      withDb((db) => readBranchPullRequestSummaries(db, organizationId, ids)),
      repositoryIds.length === 0
        ? []
        : withDb((db) =>
            db.gitHubInstallationRepository.findMany({
              where: { id: { in: repositoryIds } },
              select: { id: true, fullName: true, githubRepoId: true },
            })
          ),
      withDb((db) => readCheckWindowCounts(db, organizationId, endpoints)),
    ]);
  const repositoryById = new Map(
    repositories.map(({ id, ...repository }) => [id, repository])
  );
  const pullRequestsByBranch = groupByBranch(pullRequests, (pullRequest) => [
    pullRequest.branchArtifactId,
  ]);
  const measurements = new Map<string, ArtifactLinkBranchMeasurements>();
  for (const { id, branch } of endpoints) {
    const { selected, pullRequest } = selectLinkedBranchPullRequest({
      id,
      branch: {
        repositoryId: branch.repositoryId,
        repositoryFullName: branch.repositoryFullName,
        repository: branch.repositoryId
          ? (repositoryById.get(branch.repositoryId) ?? null)
          : null,
      },
      pullRequestDetails: pullRequestsByBranch.get(id) ?? [],
    });
    const checks = projectSelectedPullRequestCheckCounts(
      { ...branch, checkWindow: checkWindows.get(id) ?? EMPTY_CHECK_WINDOW },
      selected?.headRefOid ?? null
    );
    const loc = resolveDetailLoc(
      currentFileTotals(
        fileTotalsById.get(id) ?? EMPTY_BRANCH_FILE_CHANGE_TOTALS,
        branch.fileCacheHeadSha,
        branch.headSha,
        branch.fileCacheCapped
      ),
      selected
    );
    measurements.set(id, {
      pullRequest,
      checksStatus: checks.checksStatus,
      checksPassed: checks.checksPassed,
      checksTotal: checks.checksTotal,
      additions: loc.additions,
      deletions: loc.deletions,
    });
  }
  return measurements;
}

const EMPTY_CHECK_WINDOW: BranchStoredCheckWindowCounts = {
  windowSaturated: false,
  headRows: 0,
  folded: [],
};

type CheckWindowCountRow = BranchStoredCheckOutcomeCount & {
  branchArtifactId: string;
  folded: boolean;
  windowRows: number;
  headRows: number;
};

async function readCheckWindowCounts(
  db: Prisma.TransactionClient,
  organizationId: string,
  endpoints: readonly BranchMeasurementEndpoint[]
): Promise<Map<string, BranchStoredCheckWindowCounts>> {
  const rows = await db.$queryRaw<CheckWindowCountRow[]>(Prisma.sql`
    SELECT w."branch_artifact_id" AS "branchArtifactId",
      w."status",
      w."conclusion",
      w."kind",
      w."provider_key" <> '' AS "hasProviderKey",
      (w."is_head" AND w."head_rank" <= ${BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT}) AS "folded",
      w."window_rows"::int AS "windowRows",
      w."head_rows"::int AS "headRows",
      COUNT(*)::int AS "count"
    FROM (
      SELECT c.*,
        COUNT(*) OVER (PARTITION BY c."branch_artifact_id") AS "window_rows",
        COUNT(*) FILTER (WHERE c."is_head")
          OVER (PARTITION BY c."branch_artifact_id") AS "head_rows",
        ROW_NUMBER() OVER (
          PARTITION BY c."branch_artifact_id", c."is_head"
          ORDER BY c."position", c."provider_key"
        ) AS "head_rank"
      FROM (VALUES ${Prisma.join(
        endpoints.map(
          ({ id, branch }) =>
            Prisma.sql`(${id}::uuid, ${branch.checksDetailHeadSha}::text)`
        )
      )}) AS v("artifact_id", "head_sha")
      JOIN "branch_detail" b ON b."artifact_id" = v."artifact_id"
      CROSS JOIN LATERAL (
        SELECT s."branch_artifact_id", s."status", s."conclusion", s."kind",
          s."provider_key", s."position",
          lower(s."head_sha") = lower(v."head_sha") AS "is_head"
        FROM "branch_status_checks" s
        WHERE s."branch_artifact_id" = b."artifact_id"
        ORDER BY s."position", s."provider_key"
        LIMIT ${BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT + 1}
      ) c
      WHERE b."organization_id" = ${organizationId}::uuid
    ) w
    GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
  `);
  const windows = new Map<
    string,
    BranchStoredCheckWindowCounts & { folded: BranchStoredCheckOutcomeCount[] }
  >();
  for (const row of rows) {
    let window = windows.get(row.branchArtifactId);
    if (!window) {
      window = {
        windowSaturated:
          row.windowRows > BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT,
        headRows: row.headRows,
        folded: [],
      };
      windows.set(row.branchArtifactId, window);
    }
    if (row.folded) {
      window.folded.push({
        status: row.status,
        conclusion: row.conclusion,
        kind: row.kind,
        hasProviderKey: row.hasProviderKey,
        count: row.count,
      });
    }
  }
  return windows;
}
