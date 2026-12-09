import type { BranchStatus } from "@repo/api/src/types/branch";
import { Prisma, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { directCommentCountService } from "@/app/artifacts/collaborators/direct-comment-count-service";
import { branchSelectedPullRequestLateralSql } from "@/app/branches/branch-associated-pull-request-sql";
import { branchListStatusSql } from "@/app/branches/branch-list-sql/branch-list-dimension-sql";

export async function readCommentCountsBestEffort(
  organizationId: string,
  artifactIds: readonly string[]
): Promise<Map<string, number>> {
  if (artifactIds.length === 0) {
    return new Map();
  }
  try {
    return await withDb((db) =>
      directCommentCountService.read(db, organizationId, artifactIds)
    );
  } catch (error) {
    logEnrichmentFailure("comment_counts", error, artifactIds.length);
    return new Map();
  }
}

export async function readBranchCanonicalStatusesBestEffort(
  organizationId: string,
  branchIds: readonly string[]
): Promise<Map<string, BranchStatus>> {
  if (branchIds.length === 0) {
    return new Map();
  }
  try {
    const rows = await withDb((db) =>
      db.$queryRaw<{ id: string; status: BranchStatus }[]>(Prisma.sql`
        SELECT a.id, ${branchListStatusSql()} AS status
        FROM artifacts a
        INNER JOIN branch_detail b ON b.artifact_id = a.id
        LEFT JOIN LATERAL (${branchSelectedPullRequestLateralSql()})
          selected_pull_request ON TRUE
        WHERE a.organization_id = ${organizationId}::uuid
          AND a.id = ANY(${branchIds}::uuid[])
      `)
    );
    return new Map(rows.map((row) => [row.id, row.status]));
  } catch (error) {
    logEnrichmentFailure("branch_canonical_status", error, branchIds.length);
    return new Map();
  }
}

function logEnrichmentFailure(
  enrichmentKind: string,
  error: unknown,
  requestedCount: number
) {
  log.warn("telemetry.enrichment_failed", {
    enrichmentKind,
    errorClass:
      error instanceof Error ? error.constructor.name : "UnknownError",
    requestedArtifactCount: requestedCount,
  });
}
