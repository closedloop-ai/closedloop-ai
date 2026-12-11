import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import { GitHubPRState } from "@repo/api/src/types/github";
import { Prisma } from "@repo/database";
import {
  BRANCH_OWNER_UNATTRIBUTED_LABEL,
  BRANCH_REPOSITORY_UNKNOWN_LABEL,
} from "@repo/lib/branches/branch-list-page";
import {
  closedloopPersonKeySql,
  displayUserNameSql,
} from "../branch-read-service/branch-session-identity-sql";
import { repositoryOwnedByArtifactOrganizationSql } from "../branch-repository-name-sql";

/**
 * The live per-branch builders behind the Branch list's stored values
 * (ISS-13964, PLN-2267): the stored-value drain recomputes `list_status`, the
 * selected pull request and lines changed from them
 * (`stored-values/pull-request-and-changes.ts`), and the page reads the stored
 * columns (`branch-list-stored-dimension-sql.ts`).
 *
 * Each is the in-database twin of one derivation in
 * `projectCanonicalCloudBranchRow` / `packages/lib/branches/branch-list-page.ts`.
 */

/**
 * The Owner dimensions: the branch's own assignee (ISS-12463), keyed and labelled
 * the way `assigneeOwnerIdentity` names the same user in JavaScript. A NULL
 * assignee, or one outside the branch's organization, is the existing
 * Unattributed key and label. A column read is always complete.
 */
export function branchListOwnerColumnsSql(): Prisma.Sql {
  return Prisma.sql`
      ${branchListOwnerKeySql()} AS owner_key,
      ${branchListOwnerLabelSql()} AS owner_label,
      ${BranchIdentityAvailability.Complete}::text AS owner_availability`;
}

export function branchListOwnerJoinSql(): Prisma.Sql {
  return Prisma.sql`
    LEFT JOIN users branch_owner_user
      ON branch_owner_user.id = a.assignee_id
      AND branch_owner_user.organization_id = a.organization_id
  `;
}

export function branchListRepositorySql(): Prisma.Sql {
  return Prisma.sql`COALESCE(
    branch_list_repository.full_name,
    b.repository_full_name,
    ${BRANCH_REPOSITORY_UNKNOWN_LABEL}
  )`;
}

export function branchListStatusSql(): Prisma.Sql {
  const observed = Prisma.sql`COALESCE(selected_pull_request.observed, FALSE)`;
  return Prisma.sql`CASE
    WHEN ${observed}
      AND selected_pull_request.pr_state
        = ${GitHubPRState.Merged}::"GitHubPRState"
      THEN ${BranchStatus.Merged}
    WHEN NOT ${observed} AND a.status = ${GitHubPRState.Merged}
      THEN ${BranchStatus.Merged}
    WHEN ${observed} AND COALESCE(selected_pull_request.is_draft, FALSE)
      THEN ${BranchStatus.Draft}
    WHEN a.status = ${GitHubPRState.Closed}
      OR (
        ${observed}
        AND selected_pull_request.pr_state
          = ${GitHubPRState.Closed}::"GitHubPRState"
      )
      THEN ${BranchStatus.Closed}
    WHEN NOT ${observed} THEN ${BranchStatus.Draft}
    ELSE ${BranchStatus.Open}
  END`;
}

function branchListFileCacheCurrentSql(): Prisma.Sql {
  return Prisma.sql`(
    b.head_sha IS NOT NULL
    AND b.file_cache_head_sha IS NOT NULL
    AND b.file_cache_head_sha = b.head_sha
    AND branch_file_totals.head_sha IS NOT DISTINCT FROM b.file_cache_head_sha
    AND NOT COALESCE(b.file_cache_capped, FALSE)
    AND branch_file_totals.file_count > 0
  )`;
}

export function branchListFileChangeTotalsLateralSql(): Prisma.Sql {
  return Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT
        CASE
          WHEN COUNT(DISTINCT fc.head_sha) = 1 THEN MIN(fc.head_sha)
        END AS head_sha,
        COUNT(*)::int AS file_count,
        CASE
          WHEN COUNT(*) = COUNT(fc.additions)
            THEN COALESCE(SUM(fc.additions), 0)::int
        END AS additions,
        CASE
          WHEN COUNT(*) = COUNT(fc.deletions)
            THEN COALESCE(SUM(fc.deletions), 0)::int
        END AS deletions
      FROM branch_file_changes fc
      WHERE fc.branch_artifact_id = a.id
    ) branch_file_totals ON TRUE
  `;
}

export function branchListTagsLateralSql(): Prisma.Sql {
  return Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT
        array_agg(scoped_tag.id::text ORDER BY scoped_tag.id) AS tag_ids,
        array_agg(scoped_tag.name ORDER BY scoped_tag.id) AS tag_names
      FROM (
        SELECT DISTINCT ON (t.id) t.id, t.name
        FROM tag_artifacts ta
        INNER JOIN tags t ON t.id = ta.tag_id
        WHERE ta.artifact_id = a.id
          AND t.organization_id = a.organization_id
        ORDER BY t.id
      ) scoped_tag
    ) branch_tags ON TRUE
  `;
}

export function branchListRepositoryJoinSql(): Prisma.Sql {
  return Prisma.sql`LEFT JOIN github_installation_repositories branch_list_repository
      ON branch_list_repository.id = b.repository_id
      AND ${repositoryOwnedByArtifactOrganizationSql(Prisma.sql`branch_list_repository`)}`;
}

export function branchListResolvedLocSql(): {
  cacheAdditions: Prisma.Sql;
  cacheDeletions: Prisma.Sql;
  cacheFilesChanged: Prisma.Sql;
  additions: Prisma.Sql;
  deletions: Prisma.Sql;
  filesChanged: Prisma.Sql;
} {
  const cacheAdditions = Prisma.sql`CASE
    WHEN ${branchListFileCacheCurrentSql()} THEN branch_file_totals.additions
  END`;
  const cacheDeletions = Prisma.sql`CASE
    WHEN ${branchListFileCacheCurrentSql()} THEN branch_file_totals.deletions
  END`;
  const cacheFilesChanged = Prisma.sql`CASE
    WHEN ${branchListFileCacheCurrentSql()} THEN branch_file_totals.file_count
  END`;
  const resolved = (
    cache: Prisma.Sql,
    pullRequest: Prisma.Sql
  ): Prisma.Sql => Prisma.sql`CASE
    WHEN ${cacheAdditions} IS NOT NULL AND ${cacheDeletions} IS NOT NULL
      THEN ${cache}
    WHEN selected_pull_request.additions IS NOT NULL
      AND selected_pull_request.deletions IS NOT NULL
      THEN ${pullRequest}
    ELSE ${cache}
  END`;
  return {
    cacheAdditions,
    cacheDeletions,
    cacheFilesChanged,
    additions: resolved(
      cacheAdditions,
      Prisma.sql`selected_pull_request.additions`
    ),
    deletions: resolved(
      cacheDeletions,
      Prisma.sql`selected_pull_request.deletions`
    ),
    filesChanged: resolved(
      cacheFilesChanged,
      Prisma.sql`COALESCE(selected_pull_request_row.changed_files, ${cacheFilesChanged})`
    ),
  };
}

export function branchListOwnerKeySql(): Prisma.Sql {
  return Prisma.sql`COALESCE(
        ${closedloopPersonKeySql(Prisma.sql`branch_owner_user.id`)},
        ${BRANCH_OWNER_UNATTRIBUTED_LABEL}
      )`;
}

export function branchListOwnerLabelSql(): Prisma.Sql {
  return Prisma.sql`COALESCE(
        ${displayUserNameSql(Prisma.sql`branch_owner_user`)},
        ${BRANCH_OWNER_UNATTRIBUTED_LABEL}
      )`;
}
