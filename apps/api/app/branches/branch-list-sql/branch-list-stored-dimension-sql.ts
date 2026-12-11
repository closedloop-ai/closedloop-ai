import {
  BranchListLastActiveRange,
  BranchListPullRequestPresence,
  type BranchServerPageQuery,
} from "@repo/api/src/types/branch-list-contract";
import { Prisma } from "@repo/database";
import {
  BranchCandidateActivity,
  branchCandidateSortActivityExpr,
} from "../branch-candidate-activity-sql";
import {
  branchCandidateActivityPredicateSql,
  branchCandidateStaticWhereClause,
  normalizedRepositorySortKey,
} from "../branch-candidate-read";
import type { BranchListOperationQuery } from "../branch-list-query";
import {
  branchListOwnerColumnsSql,
  branchListOwnerJoinSql,
  branchListRepositoryJoinSql,
  branchListRepositorySql,
  branchListTagsLateralSql,
} from "./branch-list-dimension-sql";
import { branchListDateWindowSql } from "./branch-list-filter-sql";

export function branchListStoredDimensionCteSql(
  organizationId: string,
  query: BranchListOperationQuery,
  evaluationNow: Date,
  pageQuery: BranchServerPageQuery
): Prisma.Sql {
  const activity = BranchCandidateActivity.Stored;
  const lastActiveAt = branchListLastActiveAtSql(evaluationNow);
  return Prisma.sql`
    SELECT
      a.id,
      ${normalizedRepositorySortKey()} AS "repositorySortKey",
      btrim(b.branch_name) AS "branchSortKey",
      b.last_activity_at AS "lastActivityAt",
      row_number() OVER (
        ORDER BY ${branchCandidateSortActivityExpr(evaluationNow, activity)} DESC NULLS LAST,
          ${normalizedRepositorySortKey()} ASC,
          btrim(b.branch_name) ASC,
          a.id ASC
      ) AS row_ord,
      ${lastActiveAt} AS last_active_at,
      ${branchListLastActiveRangeSql(evaluationNow)} AS last_active_range,
      b.branch_name,
      ${branchListRepositorySql()} AS repository,
      b.list_status AS status,
      a.priority AS priority,
      list_pull_request.number AS pull_request_number,
      ${branchListPullRequestPresenceSql()} AS pull_request_presence,
      ${branchListLocChangeSql()} AS loc_change,
      b.session_count,
      COALESCE(branch_tags.tag_ids, ARRAY[]::text[]) AS tag_ids,
      COALESCE(branch_tags.tag_names, ARRAY[]::text[]) AS tag_names,
      ${branchListOwnerColumnsSql()}
    FROM artifacts a
    INNER JOIN branch_detail b ON b.artifact_id = a.id
    LEFT JOIN pull_request_detail list_pull_request
      ON list_pull_request.id = b.list_pull_request_detail_id
    ${branchListRepositoryJoinSql()}
    ${branchListTagsLateralSql()}
    ${branchListOwnerJoinSql()}
    ${branchCandidateStaticWhereClause(organizationId, query)}
      AND b.organization_id = ${organizationId}::uuid
      AND ${branchCandidateActivityPredicateSql(query, evaluationNow, activity)}
      AND ${branchListDateWindowSql(pageQuery, lastActiveAt)}
  `;
}

export function branchListLastActiveAtSql(evaluationNow: Date): Prisma.Sql {
  return Prisma.sql`CASE
    WHEN b.last_activity_at <= ${evaluationNow} THEN b.last_activity_at
  END`;
}

export function branchListLastActiveRangeSql(evaluationNow: Date): Prisma.Sql {
  const occurredAt = branchListLastActiveAtSql(evaluationNow);
  const age = Prisma.sql`EXTRACT(EPOCH FROM (${evaluationNow} - ${occurredAt})) * 1000`;
  return Prisma.sql`CASE
    WHEN ${occurredAt} IS NULL THEN NULL
    WHEN ${age} < 0 THEN NULL
    WHEN ${age} < ${60 * 60 * 1000}
      THEN ${BranchListLastActiveRange.WithinLastHour}
    WHEN ${age} < ${7 * 60 * 60 * 1000}
      THEN ${BranchListLastActiveRange.OneToSixHours}
    WHEN ${age} < ${24 * 60 * 60 * 1000}
      THEN ${BranchListLastActiveRange.SevenToTwentyFourHours}
    ELSE ${BranchListLastActiveRange.OneDayOrMore}
  END`;
}

export function branchListPullRequestPresenceSql(): Prisma.Sql {
  return Prisma.sql`CASE
    WHEN (
      b.associated_pull_request_count > 0
      OR list_pull_request.number IS NOT NULL
    ) THEN ${BranchListPullRequestPresence.Linked}
    ELSE ${BranchListPullRequestPresence.None}
  END`;
}

export function branchListLocChangeSql(): Prisma.Sql {
  return Prisma.sql`CASE
    WHEN b.loc_additions IS NULL AND b.loc_deletions IS NULL THEN NULL
    ELSE COALESCE(b.loc_additions, 0) + COALESCE(b.loc_deletions, 0)
  END`;
}
