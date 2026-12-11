import { BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { Prisma } from "@repo/database";

export function pullRequestAndChangesOracleSql(
  organizationId: string,
  branchIds?: readonly string[]
): Prisma.Sql {
  const cacheAdditions = Prisma.sql`CASE
    WHEN ${fileCacheCurrentSql()} THEN branch_file_totals.additions
  END`;
  const cacheDeletions = Prisma.sql`CASE
    WHEN ${fileCacheCurrentSql()} THEN branch_file_totals.deletions
  END`;
  const cacheFilesChanged = Prisma.sql`CASE
    WHEN ${fileCacheCurrentSql()} THEN branch_file_totals.file_count
  END`;
  const cacheEnriched = Prisma.sql`${cacheAdditions} IS NOT NULL AND ${cacheDeletions} IS NOT NULL`;
  const pullRequestEnriched = Prisma.sql`selected_pull_request.additions IS NOT NULL
      AND selected_pull_request.deletions IS NOT NULL`;
  return Prisma.sql`
    SELECT b.artifact_id::text AS target_id,
           selected_pull_request.id AS list_pull_request_detail_id,
           selected_pull_request.associated_count AS associated_pull_request_count,
           selected_pull_request.observed AS list_pull_request_observed,
           ${listStatusSql()} AS list_status,
           CASE
             WHEN ${cacheEnriched} THEN ${cacheAdditions}
             WHEN ${pullRequestEnriched} THEN selected_pull_request.additions
             ELSE ${cacheAdditions}
           END AS loc_additions,
           CASE
             WHEN ${cacheEnriched} THEN ${cacheDeletions}
             WHEN ${pullRequestEnriched} THEN selected_pull_request.deletions
             ELSE ${cacheDeletions}
           END AS loc_deletions,
           CASE
             WHEN ${cacheEnriched} THEN ${cacheFilesChanged}
             WHEN ${pullRequestEnriched}
               THEN COALESCE(selected_pull_request_row.changed_files, ${cacheFilesChanged})
             ELSE ${cacheFilesChanged}
           END AS loc_files_changed,
           ${cacheAdditions} AS loc_cache_additions,
           ${cacheDeletions} AS loc_cache_deletions,
           CASE
             WHEN EXISTS (
               SELECT 1
               FROM branch_file_changes fc
               WHERE fc.branch_artifact_id = a.id
             ) THEN (
               SELECT COALESCE(SUM(COALESCE(fc.additions, 0) + COALESCE(fc.deletions, 0)), 0)
               FROM branch_file_changes fc
               WHERE fc.branch_artifact_id = a.id
             )::int
           END AS file_change_raw_total
    FROM branch_detail b
    CROSS JOIN LATERAL (
      SELECT b.artifact_id AS id,
             b.organization_id AS organization_id,
             artifact.status AS status
      FROM artifacts artifact
      WHERE artifact.id = b.artifact_id
    ) a
    LEFT JOIN LATERAL (${selectedPullRequestLateralSql()})
      selected_pull_request ON TRUE
    LEFT JOIN pull_request_detail selected_pull_request_row
      ON selected_pull_request_row.id = selected_pull_request.id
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
    WHERE b.organization_id = ${organizationId}::uuid
      ${branchIds ? Prisma.sql`AND b.artifact_id = ANY (${[...branchIds]}::uuid[])` : Prisma.empty}
  `;
}

function listStatusSql(): Prisma.Sql {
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

function fileCacheCurrentSql(): Prisma.Sql {
  return Prisma.sql`(
    b.head_sha IS NOT NULL
    AND b.file_cache_head_sha IS NOT NULL
    AND b.file_cache_head_sha = b.head_sha
    AND branch_file_totals.head_sha IS NOT DISTINCT FROM b.file_cache_head_sha
    AND NOT COALESCE(b.file_cache_capped, FALSE)
    AND branch_file_totals.file_count > 0
  )`;
}

function selectedPullRequestLateralSql(): Prisma.Sql {
  return Prisma.sql`
    ${selectionCtesSql()}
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
    LEFT JOIN LATERAL (${selectedBodySql()}) selected ON TRUE
  `;
}

function selectionCtesSql(): Prisma.Sql {
  return Prisma.sql`
    WITH snapshot AS MATERIALIZED (
      SELECT
        prd.id,
        prd.number,
        ${repositoryIdentitySql()} AS repository_full_name,
        prd.repository_id,
        (
          SELECT selected_repository.github_repo_id
          FROM github_installation_repositories selected_repository
          WHERE selected_repository.id = prd.repository_id
        ) AS repository_github_id,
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
        (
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
        ) AS observed,
        (
          prd.number IS NULL
          OR prd.number <= 0
          OR ${repositoryIdentitySql()} IS NULL
          OR array_length(string_to_array(${repositoryIdentitySql()}, '/'), 1) <> 2
          OR split_part(${repositoryIdentitySql()}, '/', 1) = ''
          OR split_part(${repositoryIdentitySql()}, '/', 2) = ''
        ) AS invalid_identity,
        (
          prd.is_draft = TRUE
          AND (
            prd.pr_state <> ${GitHubPRState.Open}::"GitHubPRState"
            OR prd.merged_at IS NOT NULL
          )
        ) AS invalid_lifecycle
      FROM pull_request_detail prd
      LEFT JOIN github_installation_repositories prd_repository
        ON prd_repository.id = prd.repository_id
        AND ${ownedByArtifactOrganizationSql(Prisma.sql`prd_repository`)}
      LEFT JOIN github_installation_repositories branch_repository
        ON branch_repository.id = b.repository_id
        AND ${ownedByArtifactOrganizationSql(Prisma.sql`branch_repository`)}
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
        bool_or((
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
        )) AS conflicting,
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

function selectedBodySql(): Prisma.Sql {
  const branchRepositoryGithubId = Prisma.sql`(
    SELECT owning_repository.github_repo_id
    FROM github_installation_repositories owning_repository
    WHERE owning_repository.id = b.repository_id
  )`;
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
      AND (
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
                  AND ${ownedByArtifactOrganizationSql(Prisma.sql`owning_repository`)}
              ),
              b.repository_full_name
            )`)}
        )
      )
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

function repositoryIdentitySql(): Prisma.Sql {
  return normalizedRepositoryFullNameSql(Prisma.sql`COALESCE(
    prd_repository.full_name,
    prd.repository_full_name,
    branch_repository.full_name,
    b.repository_full_name
  )`);
}

function ownedByArtifactOrganizationSql(
  repositoryAlias: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM github_installations repository_installation
    WHERE repository_installation.id = ${repositoryAlias}.installation_id
      AND repository_installation.organization_id = a.organization_id
  )`;
}

function normalizedRepositoryFullNameSql(fullName: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`lower(regexp_replace(regexp_replace(regexp_replace(btrim(${fullName}), '^/+|/+$', '', 'g'), '\\.git$', '', 'i'), '/+$', ''))`;
}
