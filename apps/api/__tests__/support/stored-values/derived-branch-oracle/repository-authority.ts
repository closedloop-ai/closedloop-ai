import {
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
} from "@repo/api/src/types/github-read-model";
import {
  RepositoryDefaultAvailability,
  RepositoryDefaultCompleteness,
  RepositoryDefaultSource,
} from "@repo/api/src/types/repository-default-identity";
import { GitHubInstallationStatus, Prisma } from "@repo/database";
import { GitHubObservedRepositoryVerificationState } from "@/lib/github/observed-repository-store";

export function repositoryAuthorityOracleSql(
  organizationId: string,
  branchIds?: readonly string[]
): Prisma.Sql {
  return Prisma.sql`
    SELECT b.artifact_id::text AS target_id,
           ${repositoryAuthoritySql()} AS repository_authority_eligible
    FROM branch_detail b
    CROSS JOIN LATERAL (
      SELECT b.artifact_id AS id, b.organization_id AS organization_id
    ) a
    WHERE b.organization_id = ${organizationId}::uuid
      ${branchIds ? Prisma.sql`AND b.artifact_id = ANY (${[...branchIds]}::uuid[])` : Prisma.empty}
  `;
}

function repositoryAuthoritySql(): Prisma.Sql {
  return Prisma.sql`EXISTS (
    WITH repository_default_authorities AS (
      SELECT
        NULL::uuid AS repository_record_id,
        pr.head_repository_github_id AS provider_repository_id,
        LOWER(pr.head_repository_full_name) AS repository_full_name,
        pr.head_repository_default_branch_name AS default_branch_name,
        pr.head_repository_default_branch_availability AS availability,
        pr.head_repository_default_branch_completeness AS completeness,
        pr.head_repository_default_branch_reason AS reason,
        pr.head_repository_default_branch_source AS source,
        pr.head_repository_default_branch_mechanism AS mechanism,
        pr.head_repository_default_branch_trigger AS trigger,
        pr.head_repository_default_branch_credential_type AS credential_type,
        pr.head_repository_default_branch_observation_key AS observation_key,
        pr.head_repository_default_branch_observed_at AS observed_at,
        pr.head_repository_default_branch_event_at AS event_at
      FROM pull_request_detail pr
      WHERE b.current_pull_request_detail_id IS NOT NULL
        AND pr.id = b.current_pull_request_detail_id
        AND pr.branch_artifact_id = a.id
        AND pr.organization_id = a.organization_id
        AND LOWER(pr.head_repository_full_name) = b.repository_full_name
        AND ${pullRequestGroupIsPresentSql()}

      UNION ALL

      SELECT
        repository.id,
        repository.github_repo_id,
        LOWER(repository.full_name),
        repository.default_branch_name,
        repository.default_branch_availability,
        repository.default_branch_completeness,
        repository.default_branch_reason,
        repository.default_branch_source,
        repository.default_branch_mechanism,
        repository.default_branch_trigger,
        repository.default_branch_credential_type,
        repository.default_branch_observation_key,
        repository.default_branch_observed_at,
        repository.default_branch_event_at
      FROM github_installation_repositories repository
      INNER JOIN github_installations installation
        ON installation.id = repository.installation_id
      WHERE (
          (b.repository_id IS NOT NULL AND repository.id = b.repository_id)
          OR (
            b.repository_id IS NULL
            AND LOWER(repository.full_name) = b.repository_full_name
          )
        )
        AND repository.removed_at IS NULL
        AND installation.organization_id = a.organization_id
        AND installation.status = ${GitHubInstallationStatus.ACTIVE}::"GitHubInstallationStatus"
        AND ${groupIsPresentSql("repository", "default_branch")}

      UNION ALL

      SELECT
        NULL::uuid,
        public_repository.github_repo_id,
        LOWER(public_repository.full_name),
        public_repository.default_branch_name,
        public_repository.default_branch_availability,
        public_repository.default_branch_completeness,
        public_repository.default_branch_reason,
        public_repository.default_branch_source,
        public_repository.default_branch_mechanism,
        public_repository.default_branch_trigger,
        public_repository.default_branch_credential_type,
        public_repository.default_branch_observation_key,
        public_repository.default_branch_observed_at,
        public_repository.default_branch_event_at
      FROM public_repositories public_repository
      WHERE public_repository.organization_id = a.organization_id
        AND LOWER(public_repository.full_name) = b.repository_full_name
        AND ${groupIsPresentSql("public_repository", "default_branch")}

      UNION ALL

      SELECT
        NULL::uuid,
        observed_repository.github_repo_id,
        observed_repository.repository_full_name,
        observed_repository.default_branch_name,
        observed_repository.default_branch_availability,
        observed_repository.default_branch_completeness,
        observed_repository.default_branch_reason,
        observed_repository.default_branch_source,
        observed_repository.default_branch_mechanism,
        observed_repository.default_branch_trigger,
        observed_repository.default_branch_credential_type,
        observed_repository.default_branch_observation_key,
        observed_repository.default_branch_observed_at,
        observed_repository.default_branch_event_at
      FROM github_observed_repository observed_repository
      WHERE observed_repository.organization_id = a.organization_id
        AND observed_repository.repository_full_name = b.repository_full_name
        AND observed_repository.verification_state = ${GitHubObservedRepositoryVerificationState.Verified}
        AND observed_repository.github_repo_id IS NOT NULL
        AND ${groupIsPresentSql("observed_repository", "default_branch")}
    ),
    authority_order AS (
      SELECT authority.*, COALESCE(authority.event_at, authority.observed_at) AS authority_at
      FROM repository_default_authorities authority
    ),
    latest_authorities AS (
      SELECT authority.*
      FROM authority_order authority
      WHERE authority.authority_at = (
        SELECT MAX(candidate.authority_at)
        FROM authority_order candidate
      )
    ),
    branch_repository AS (
      SELECT repository.github_repo_id
      FROM github_installation_repositories repository
      INNER JOIN github_installations installation
        ON installation.id = repository.installation_id
      WHERE repository.id = b.repository_id
        AND repository.removed_at IS NULL
        AND installation.organization_id = a.organization_id
        AND installation.status = ${GitHubInstallationStatus.ACTIVE}::"GitHubInstallationStatus"
    ),
    current_pull_request_authority AS (
      SELECT pr.id
      FROM pull_request_detail pr
      WHERE pr.id = b.current_pull_request_detail_id
        AND pr.branch_artifact_id = a.id
        AND pr.organization_id = a.organization_id
        AND LOWER(pr.head_repository_full_name) = b.repository_full_name
        AND ${pullRequestGroupIsPresentSql()}
    ),
    current_pull_request_observed_authority AS (
      SELECT pr.id
      FROM pull_request_detail pr
      WHERE pr.id = b.current_pull_request_detail_id
        AND pr.organization_id = a.organization_id
        AND ${pullRequestGroupIsPresentSql()}
    ),
    current_pull_request_pointer AS (
      SELECT pr.id
      FROM pull_request_detail pr
      WHERE pr.id = b.current_pull_request_detail_id
        AND pr.branch_artifact_id = a.id
        AND pr.organization_id = a.organization_id
    ),
    current_pull_request_foreign_head_identity AS (
      SELECT pr.id
      FROM pull_request_detail pr
      WHERE pr.id = b.current_pull_request_detail_id
        AND pr.organization_id = a.organization_id
        AND (
          (
            pr.head_repository_full_name IS NOT NULL
            AND LOWER(pr.head_repository_full_name) <> b.repository_full_name
          )
          OR (
            pr.head_repository_github_id IS NOT NULL
            AND NOT EXISTS (
              SELECT 1
              FROM branch_repository repository
              WHERE repository.github_repo_id = pr.head_repository_github_id
            )
          )
        )
    )
    SELECT 1
    FROM latest_authorities latest
    HAVING COUNT(*) > 0
      AND (SELECT COALESCE(BOOL_AND(
        authority.observed_at IS NOT NULL
      ), FALSE) FROM repository_default_authorities authority)
      AND (
        b.current_pull_request_detail_id IS NULL
        OR (SELECT COUNT(*) FROM current_pull_request_pointer) = 1
      )
      AND (
        b.current_pull_request_detail_id IS NULL
        OR (
          (SELECT COUNT(*) FROM current_pull_request_observed_authority) = 0
          AND (SELECT COUNT(*) FROM current_pull_request_foreign_head_identity) = 0
        )
        OR (SELECT COUNT(*) FROM current_pull_request_authority) = 1
      )
      AND COALESCE(BOOL_AND(latest.provider_repository_id IS NOT NULL), FALSE)
      AND COALESCE(BOOL_AND(BTRIM(latest.provider_repository_id) <> ''), FALSE)
      AND COALESCE(BOOL_AND(COALESCE(
        latest.repository_full_name = b.repository_full_name,
        FALSE
      )), FALSE)
      AND COUNT(DISTINCT latest.provider_repository_id) = 1
      AND COUNT(DISTINCT latest.repository_full_name) = 1
      AND (
        b.repository_id IS NOT NULL
        OR (SELECT COUNT(DISTINCT authority.provider_repository_id)
            FROM repository_default_authorities authority) = 1
      )
      AND (
        b.repository_id IS NULL
        OR (
          (SELECT COUNT(*) FROM branch_repository) = 1
          AND COALESCE(BOOL_AND(COALESCE(
            latest.provider_repository_id = (
              SELECT repository.github_repo_id FROM branch_repository repository
            ),
            FALSE
          )), FALSE)
        )
      )
      AND COALESCE(BOOL_AND(COALESCE(
        latest.availability = ${RepositoryDefaultAvailability.Available},
        FALSE
      )), FALSE)
      AND COALESCE(BOOL_AND(COALESCE(
        latest.completeness = ${RepositoryDefaultCompleteness.Complete},
        FALSE
      )), FALSE)
      AND COALESCE(BOOL_AND(latest.default_branch_name IS NOT NULL), FALSE)
      AND COALESCE(BOOL_AND(BTRIM(latest.default_branch_name) <> ''), FALSE)
      AND COALESCE(BOOL_AND(latest.reason IS NULL), FALSE)
      AND COUNT(DISTINCT latest.default_branch_name) = 1
      AND COALESCE(BOOL_AND(latest.observation_key IS NOT NULL), FALSE)
      AND COALESCE(BOOL_AND(BTRIM(latest.observation_key) <> ''), FALSE)
      AND COALESCE(BOOL_AND(COALESCE(
        latest.source IN (${Prisma.join(known(RepositoryDefaultSource, RepositoryDefaultSource.Unknown))}),
        FALSE
      )), FALSE)
      AND COALESCE(BOOL_AND(COALESCE(
        latest.mechanism IN (${Prisma.join(known(GitHubFetchMechanism, GitHubFetchMechanism.Unknown))}),
        FALSE
      )), FALSE)
      AND COALESCE(BOOL_AND(COALESCE(
        latest.trigger IN (${Prisma.join(known(GitHubFetchTrigger, GitHubFetchTrigger.Unknown))}),
        FALSE
      )), FALSE)
      AND COALESCE(BOOL_AND(COALESCE(
        latest.credential_type IN (${Prisma.join(known(GitHubFetchCredentialType, GitHubFetchCredentialType.Unknown))}),
        FALSE
      )), FALSE)
      AND MAX(latest.default_branch_name) <> b.branch_name
  )`;
}

function pullRequestGroupIsPresentSql(): Prisma.Sql {
  return groupIsPresentSql("pr", "head_repository_default_branch");
}

function groupIsPresentSql(owner: string, prefix: string): Prisma.Sql {
  return Prisma.raw(
    `(${[
      "name",
      "availability",
      "completeness",
      "reason",
      "source",
      "mechanism",
      "trigger",
      "credential_type",
      "credential_owner_id",
      "observation_key",
      "observed_at",
      "event_at",
    ]
      .map((column) => `${owner}.${prefix}_${column} IS NOT NULL`)
      .join(" OR ")})`
  );
}

function known(vocabulary: Record<string, string>, unknown: string): string[] {
  return Object.values(vocabulary).filter((value) => value !== unknown);
}
