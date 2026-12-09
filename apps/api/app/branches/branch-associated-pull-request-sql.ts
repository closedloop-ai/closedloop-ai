import { GitHubPRState } from "@repo/api/src/types/github";
import { Prisma } from "@repo/database";
import {
  normalizedRepositoryFullNameSql,
  repositoryOwnedByArtifactOrganizationSql,
} from "./branch-repository-name-sql";

export function selectedAssociatedPullRequestExists(
  extraPredicates: Prisma.Sql[] = []
): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM (${branchSelectedPullRequestSql()}) pr
    ${
      extraPredicates.length > 0
        ? Prisma.sql`WHERE ${Prisma.join(extraPredicates, " AND ")}`
        : Prisma.empty
    }
  )`;
}

export function selectedObservedAssociatedPullRequestExists(
  extraPredicates: Prisma.Sql[] = []
): Prisma.Sql {
  return selectedAssociatedPullRequestExists([
    Prisma.sql`pr.observed`,
    ...extraPredicates,
  ]);
}

export function branchSelectedPullRequestSql(): Prisma.Sql {
  return Prisma.sql`
    ${branchPullRequestSelectionCtesSql()}
    ${branchSelectedPullRequestBodySql()}
  `;
}

export function branchSelectedPullRequestLateralSql(): Prisma.Sql {
  return Prisma.sql`
    ${branchPullRequestSelectionCtesSql()}
    SELECT
      selected.id,
      selected.number,
      selected.repository_full_name,
      selected.pr_state,
      selected.is_draft,
      selected.merged_at,
      selected.closed_at,
      selected.review_decision,
      selected.title,
      selected.html_url,
      selected.additions,
      selected.deletions,
      COALESCE(selected.observed, FALSE) AS observed,
      (SELECT COUNT(*)::int FROM resolved) AS associated_count
    FROM (SELECT 1) one
    LEFT JOIN LATERAL (${branchSelectedPullRequestBodySql()}) selected ON TRUE
  `;
}

function branchPullRequestSelectionCtesSql(): Prisma.Sql {
  return Prisma.sql`
    WITH snapshot AS MATERIALIZED (
      SELECT
        prd.id,
        prd.number,
        ${branchPullRequestRepositoryIdentitySql()} AS repository_full_name,
        prd.repository_id,
        ${pullRequestRepositoryGithubIdSql()} AS repository_github_id,
        CASE
          WHEN prd.merged_at IS NOT NULL
            THEN ${GitHubPRState.Merged}::"GitHubPRState"
          ELSE prd.pr_state
        END AS pr_state,
        prd.is_draft,
        prd.merged_at,
        prd.closed_at,
        prd.github_created_at,
        prd.review_decision,
        prd.title,
        prd.html_url,
        prd.additions,
        prd.deletions,
        prd.last_verified_at,
        ${observedPullRequestEvidenceSql()} AS observed,
        ${invalidPullRequestIdentitySql()} AS invalid_identity,
        ${invalidPullRequestLifecycleSql()} AS invalid_lifecycle
      FROM pull_request_detail prd
      LEFT JOIN github_installation_repositories prd_repository
        ON prd_repository.id = prd.repository_id
        AND ${repositoryOwnedByArtifactOrganizationSql(Prisma.sql`prd_repository`)}
      LEFT JOIN github_installation_repositories branch_repository
        ON branch_repository.id = b.repository_id
        AND ${repositoryOwnedByArtifactOrganizationSql(Prisma.sql`branch_repository`)}
      WHERE prd.branch_artifact_id = a.id
    ),
    ranked AS (
      SELECT
        snapshot.*,
        row_number() OVER recency AS recency_rank,
        first_value(snapshot.id) OVER recency AS newest_id,
        first_value(snapshot.last_verified_at) OVER recency
          AS newest_last_verified_at,
        first_value(snapshot.pr_state) OVER recency AS newest_pr_state,
        first_value(snapshot.is_draft) OVER recency AS newest_is_draft,
        first_value(snapshot.github_created_at) OVER recency
          AS newest_github_created_at,
        first_value(snapshot.closed_at) OVER recency AS newest_closed_at,
        first_value(snapshot.merged_at) OVER recency AS newest_merged_at
      FROM snapshot
      WHERE NOT snapshot.invalid_identity
        AND NOT snapshot.invalid_lifecycle
      WINDOW recency AS (
        PARTITION BY snapshot.repository_full_name, snapshot.number
        ORDER BY snapshot.last_verified_at DESC NULLS LAST, snapshot.id
        ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
      )
    ),
    identity_group AS (
      SELECT
        ranked.repository_full_name,
        ranked.number,
        bool_or(${branchPullRequestUnrankableConflictSql()}) AS conflicting,
        bool_or(ranked.observed) AS observed,
        (array_agg(ranked.id ORDER BY ranked.recency_rank))[1] AS id,
        (array_agg(ranked.repository_id ORDER BY ranked.recency_rank))[1]
          AS repository_id,
        (array_agg(ranked.repository_github_id ORDER BY ranked.recency_rank))[1]
          AS repository_github_id,
        (array_agg(ranked.pr_state ORDER BY ranked.recency_rank))[1] AS pr_state,
        (array_agg(ranked.is_draft ORDER BY ranked.recency_rank))[1] AS is_draft,
        (array_agg(ranked.merged_at ORDER BY ranked.recency_rank))[1]
          AS merged_at,
        (array_agg(ranked.closed_at ORDER BY ranked.recency_rank))[1]
          AS closed_at,
        (array_agg(ranked.additions ORDER BY ranked.recency_rank))[1]
          AS additions,
        (array_agg(ranked.deletions ORDER BY ranked.recency_rank))[1]
          AS deletions,
        (array_agg(ranked.title ORDER BY ranked.recency_rank)
          FILTER (WHERE ranked.title IS NOT NULL))[1] AS title,
        (array_agg(ranked.html_url ORDER BY ranked.recency_rank)
          FILTER (WHERE ranked.html_url IS NOT NULL))[1] AS html_url,
        (array_agg(ranked.review_decision ORDER BY ranked.recency_rank)
          FILTER (WHERE ranked.review_decision IS NOT NULL))[1]
          AS review_decision
      FROM ranked
      GROUP BY ranked.repository_full_name, ranked.number
    ),
    resolved AS (
      SELECT
        identity_group.*,
        (
          identity_group.pr_state = ${GitHubPRState.Open}::"GitHubPRState"
          AND identity_group.observed
        ) AS is_active,
        CASE
          WHEN identity_group.merged_at IS NOT NULL
            THEN identity_group.merged_at
          WHEN identity_group.pr_state = ${GitHubPRState.Closed}::"GitHubPRState"
            THEN identity_group.closed_at
        END AS terminal_at
      FROM identity_group
      WHERE NOT identity_group.conflicting
    ),
    selection_flags AS (
      SELECT
        (
          EXISTS (
            SELECT 1 FROM snapshot
            WHERE snapshot.invalid_identity OR snapshot.invalid_lifecycle
          )
          OR EXISTS (
            SELECT 1 FROM identity_group WHERE identity_group.conflicting
          )
          OR (
            SELECT
              COUNT(*) FILTER (WHERE resolved.is_active) > 1
              OR COUNT(*) FILTER (
                WHERE resolved.pr_state = ${GitHubPRState.Open}::"GitHubPRState"
                  AND NOT resolved.observed
              ) > 1
            FROM resolved
          )
        ) AS blocking,
        (
          SELECT COUNT(*) FILTER (WHERE resolved.is_active) FROM resolved
        ) AS active_count,
        (
          SELECT COUNT(*) FILTER (WHERE resolved.terminal_at IS NOT NULL)
          FROM resolved
        ) AS terminal_count,
        (
          SELECT bool_or(
            ranked.pr_state <> ${GitHubPRState.Open}::"GitHubPRState"
            AND CASE
              WHEN ranked.merged_at IS NOT NULL THEN ranked.merged_at
              WHEN ranked.pr_state = ${GitHubPRState.Closed}::"GitHubPRState"
                THEN ranked.closed_at
            END IS NULL
          )
          FROM ranked
        ) IS TRUE AS missing_terminal
    )
  `;
}

function branchSelectedPullRequestBodySql(): Prisma.Sql {
  return Prisma.sql`
    SELECT
      resolved.id,
      resolved.number,
      resolved.repository_full_name,
      resolved.pr_state,
      resolved.is_draft,
      resolved.merged_at,
      resolved.closed_at,
      resolved.review_decision,
      resolved.title,
      resolved.html_url,
      resolved.additions,
      resolved.deletions,
      resolved.observed
    FROM resolved
    CROSS JOIN selection_flags
    WHERE NOT selection_flags.blocking
      AND ${branchSelectedPullRequestOwnedSql()}
      AND CASE
        WHEN selection_flags.active_count = 1 THEN resolved.is_active
        WHEN selection_flags.active_count > 0 THEN FALSE
        WHEN selection_flags.missing_terminal THEN FALSE
        WHEN selection_flags.terminal_count > 0
          THEN resolved.terminal_at IS NOT NULL
        ELSE NOT resolved.observed
      END
    ORDER BY
      CASE
        WHEN selection_flags.active_count = 0
          AND selection_flags.terminal_count > 0
          THEN resolved.terminal_at
      END DESC NULLS LAST,
      resolved.repository_full_name COLLATE "C" ASC,
      resolved.number ASC
    LIMIT 1
  `;
}

function branchPullRequestUnrankableConflictSql(): Prisma.Sql {
  return Prisma.sql`(
    ranked.id <> ranked.newest_id
    AND (
      ranked.newest_last_verified_at IS NULL
      OR ranked.last_verified_at IS NULL
      OR ranked.newest_last_verified_at = ranked.last_verified_at
    )
    AND NOT (
      ranked.pr_state IS NOT DISTINCT FROM ranked.newest_pr_state
      AND ranked.is_draft IS NOT DISTINCT FROM ranked.newest_is_draft
      AND ranked.github_created_at
        IS NOT DISTINCT FROM ranked.newest_github_created_at
      AND ranked.closed_at IS NOT DISTINCT FROM ranked.newest_closed_at
      AND ranked.merged_at IS NOT DISTINCT FROM ranked.newest_merged_at
    )
  )`;
}

function branchPullRequestRepositoryIdentitySql(): Prisma.Sql {
  return normalizedRepositoryFullNameSql(Prisma.sql`COALESCE(
    prd_repository.full_name,
    prd.repository_full_name,
    branch_repository.full_name,
    b.repository_full_name
  )`);
}

function invalidPullRequestIdentitySql(): Prisma.Sql {
  const identity = branchPullRequestRepositoryIdentitySql();
  return Prisma.sql`(
    prd.number IS NULL
    OR prd.number <= 0
    OR ${identity} IS NULL
    OR array_length(string_to_array(${identity}, '/'), 1) <> 2
    OR split_part(${identity}, '/', 1) = ''
    OR split_part(${identity}, '/', 2) = ''
  )`;
}

function invalidPullRequestLifecycleSql(): Prisma.Sql {
  return Prisma.sql`(
    prd.is_draft = TRUE
    AND (
      prd.pr_state <> ${GitHubPRState.Open}::"GitHubPRState"
      OR prd.merged_at IS NOT NULL
    )
  )`;
}

function branchSelectedPullRequestOwnedSql(): Prisma.Sql {
  const branchRepositoryGithubId = branchRepositoryGithubIdSql();
  return Prisma.sql`(
    (
      resolved.repository_github_id IS NOT NULL
      AND ${branchRepositoryGithubId} IS NOT NULL
      AND resolved.repository_github_id = ${branchRepositoryGithubId}
    )
    OR (
      (
        resolved.repository_github_id IS NULL
        OR ${branchRepositoryGithubId} IS NULL
      )
      AND resolved.repository_full_name
        = ${normalizedRepositoryFullNameSql(Prisma.sql`COALESCE(
          (
            SELECT owning_repository.full_name
            FROM github_installation_repositories owning_repository
            WHERE owning_repository.id = b.repository_id
              AND ${repositoryOwnedByArtifactOrganizationSql(Prisma.sql`owning_repository`)}
          ),
          b.repository_full_name
        )`)}
    )
  )`;
}

function branchRepositoryGithubIdSql(): Prisma.Sql {
  return Prisma.sql`(
    SELECT owning_repository.github_repo_id
    FROM github_installation_repositories owning_repository
    WHERE owning_repository.id = b.repository_id
  )`;
}

function pullRequestRepositoryGithubIdSql(): Prisma.Sql {
  return Prisma.sql`(
    SELECT selected_repository.github_repo_id
    FROM github_installation_repositories selected_repository
    WHERE selected_repository.id = prd.repository_id
  )`;
}

function observedPullRequestEvidenceSql(): Prisma.Sql {
  return Prisma.sql`(
    prd.merged_at IS NOT NULL
    OR prd.closed_at IS NOT NULL
    OR prd.pr_state IN (
      ${GitHubPRState.Merged}::"GitHubPRState",
      ${GitHubPRState.Closed}::"GitHubPRState"
    )
    OR prd.is_draft = TRUE
    OR prd.github_created_at IS NOT NULL
    OR prd.title IS NOT NULL
    OR prd.review_decision IS NOT NULL
    OR prd.additions IS NOT NULL
    OR prd.deletions IS NOT NULL
    OR prd.changed_files IS NOT NULL
  )`;
}
