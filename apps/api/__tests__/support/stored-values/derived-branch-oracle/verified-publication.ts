import { BranchPushSource } from "@repo/api/src/types/artifact";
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

export function verifiedPublicationOracleSql(
  organizationId: string,
  branchIds?: readonly string[]
): Prisma.Sql {
  return Prisma.sql`
    SELECT b.artifact_id::text AS target_id,
           ${verifiedPublicationSql()} IS TRUE AS verified_publication
    FROM branch_detail b
    CROSS JOIN LATERAL (
      SELECT b.artifact_id AS id, b.organization_id AS organization_id
    ) a
    WHERE b.organization_id = ${organizationId}::uuid
      ${branchIds ? Prisma.sql`AND b.artifact_id = ANY (${[...branchIds]}::uuid[])` : Prisma.empty}
  `;
}

function verifiedPublicationSql(): Prisma.Sql {
  return Prisma.sql`(
    (
      b.first_pushed_at IS NOT NULL
      AND isfinite(b.first_pushed_at)
      AND b.push_source IN (${Prisma.join([BranchPushSource.Session, BranchPushSource.Webhook])})
    )
    OR EXISTS (
      SELECT 1
      FROM pull_request_detail published_pr
      WHERE published_pr.organization_id = a.organization_id
        AND published_pr.branch_artifact_id = a.id
        AND published_pr.head_ref_oid IS NOT NULL
        AND published_pr.head_ref_oid ~ '^[0-9a-fA-F]{40}$'
        AND published_pr.head_ref_name IS NOT NULL
        AND btrim(published_pr.head_ref_name) = b.branch_name
        AND published_pr.head_repository_github_id IS NOT NULL
        AND btrim(published_pr.head_repository_github_id) <> ''
        AND published_pr.head_repository_full_name IS NOT NULL
        AND ${normalizedRepositoryFullNameSql(Prisma.sql`published_pr.head_repository_full_name`)}
          = ${normalizedRepositoryFullNameSql(Prisma.sql`b.repository_full_name`)}
        AND published_pr.head_repository_default_branch_availability = ${RepositoryDefaultAvailability.Available}
        AND published_pr.head_repository_default_branch_completeness = ${RepositoryDefaultCompleteness.Complete}
        AND published_pr.head_repository_default_branch_name IS NOT NULL
        AND btrim(published_pr.head_repository_default_branch_name) <> ''
        AND published_pr.head_repository_default_branch_name <> b.branch_name
        AND published_pr.head_repository_default_branch_reason IS NULL
        AND published_pr.head_repository_default_branch_source IN (${Prisma.join(known(RepositoryDefaultSource, RepositoryDefaultSource.Unknown))})
        AND published_pr.head_repository_default_branch_mechanism IN (${Prisma.join(known(GitHubFetchMechanism, GitHubFetchMechanism.Unknown))})
        AND published_pr.head_repository_default_branch_trigger IN (${Prisma.join(known(GitHubFetchTrigger, GitHubFetchTrigger.Unknown))})
        AND published_pr.head_repository_default_branch_credential_type IN (${Prisma.join(known(GitHubFetchCredentialType, GitHubFetchCredentialType.Unknown))})
        AND published_pr.head_repository_default_branch_observation_key IS NOT NULL
        AND btrim(published_pr.head_repository_default_branch_observation_key) <> ''
        AND published_pr.head_repository_default_branch_observed_at IS NOT NULL
        AND isfinite(published_pr.head_repository_default_branch_observed_at)
        AND (
          b.repository_id IS NULL
          OR EXISTS (
            SELECT 1
            FROM github_installation_repositories publication_repository
            INNER JOIN github_installations publication_installation
              ON publication_installation.id = publication_repository.installation_id
            WHERE publication_repository.id = b.repository_id
              AND publication_repository.removed_at IS NULL
              AND publication_installation.organization_id = a.organization_id
              AND publication_installation.status = ${GitHubInstallationStatus.ACTIVE}::"GitHubInstallationStatus"
              AND publication_repository.github_repo_id = published_pr.head_repository_github_id
          )
        )
    )
  )`;
}

function normalizedRepositoryFullNameSql(fullName: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`lower(regexp_replace(regexp_replace(regexp_replace(btrim(${fullName}), '^/+|/+$', '', 'g'), '\\.git$', '', 'i'), '/+$', ''))`;
}

function known(vocabulary: Record<string, string>, unknown: string): string[] {
  return Object.values(vocabulary).filter((value) => value !== unknown);
}
