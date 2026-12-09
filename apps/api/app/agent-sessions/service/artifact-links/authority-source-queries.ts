import { GitHubInstallationStatus, Prisma } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import { GitHubObservedRepositoryVerificationState } from "@/lib/github/observed-repository-store";
import type { AgentSessionUpsertTx } from "../records";

export const REPOSITORY_NAME_QUERY_CHUNK_SIZE = 100;

export type SessionRepositoryAuthorityRow = {
  id: string;
  githubRepoId: string | null;
  fullName: string;
  defaultBranchName: string | null;
  defaultBranchAvailability: string | null;
  defaultBranchCompleteness: string | null;
  defaultBranchReason: string | null;
  defaultBranchSource: string | null;
  defaultBranchMechanism: string | null;
  defaultBranchTrigger: string | null;
  defaultBranchCredentialType: string | null;
  defaultBranchCredentialOwnerId: string | null;
  defaultBranchObservationKey: string | null;
  defaultBranchObservedAt: Date | null;
  defaultBranchEventAt: Date | null;
};

export type SessionAuthoritySourceRow = {
  repository: SessionRepositoryAuthorityRow;
  repositoryId: string | null;
  source: RepositoryIdentitySource;
};

export type SessionRepositoryIdentityRow = {
  repositoryId: string | null;
  githubRepoId: string | null;
  fullName: string;
  source: RepositoryIdentitySource;
};

export async function readLockedIdentityRows(
  tx: Pick<AgentSessionUpsertTx, "$queryRaw">,
  organizationId: string,
  normalizedNames: readonly string[]
): Promise<SessionRepositoryIdentityRow[]> {
  const rows = await readLockedInstallationIdentityRows(
    tx,
    organizationId,
    normalizedNames
  );
  const answered = new Set(rows.map((row) => row.fullName.toLowerCase()));
  const unanswered = normalizedNames.filter((name) => !answered.has(name));
  if (unanswered.length === 0) {
    return rows;
  }
  rows.push(
    ...(await readNonInstallationIdentityRows(tx, organizationId, unanswered))
  );
  return rows;
}

async function readLockedInstallationIdentityRows(
  tx: Pick<AgentSessionUpsertTx, "$queryRaw">,
  organizationId: string,
  normalizedNames: readonly string[]
): Promise<SessionRepositoryIdentityRow[]> {
  const rows: SessionRepositoryIdentityRow[] = [];
  for (const nameChunk of chunksOf(
    normalizedNames,
    REPOSITORY_NAME_QUERY_CHUNK_SIZE
  )) {
    const names = Prisma.join(nameChunk);
    const chunkRows = await tx.$queryRaw<SessionRepositoryIdentityColumns[]>(
      Prisma.sql`
        SELECT
          repository.id AS "repositoryId",
          repository.github_repo_id AS "githubRepoId",
          repository.full_name AS "fullName"
        FROM github_installation_repositories repository
        INNER JOIN github_installations installation
          ON installation.id = repository.installation_id
        WHERE installation.organization_id = ${organizationId}
          AND installation.status = ${GitHubInstallationStatus.ACTIVE}::"GitHubInstallationStatus"
          AND repository.removed_at IS NULL
          AND LOWER(repository.full_name) IN (${names})
        FOR SHARE OF repository, installation
      `
    );
    rows.push(
      ...chunkRows.map((row) => ({
        ...row,
        source: RepositoryIdentitySource.Installation,
      }))
    );
  }
  return rows;
}

async function readNonInstallationIdentityRows(
  tx: Pick<AgentSessionUpsertTx, "$queryRaw">,
  organizationId: string,
  normalizedNames: readonly string[]
): Promise<SessionRepositoryIdentityRow[]> {
  const rows: SessionRepositoryIdentityRow[] = [];
  for (const nameChunk of chunksOf(
    normalizedNames,
    REPOSITORY_NAME_QUERY_CHUNK_SIZE
  )) {
    const names = Prisma.join(nameChunk);
    const [publicChunk, pullRequestChunk, observedChunk] = await Promise.all([
      tx.$queryRaw<SessionRepositoryIdentityColumns[]>(Prisma.sql`
        SELECT DISTINCT
          NULL::text AS "repositoryId",
          repository.github_repo_id AS "githubRepoId",
          repository.full_name AS "fullName"
        FROM public_repositories repository
        WHERE repository.organization_id = ${organizationId}
          AND LOWER(repository.full_name) IN (${names})
      `),
      tx.$queryRaw<SessionRepositoryIdentityColumns[]>(Prisma.sql`
        SELECT DISTINCT
          NULL::text AS "repositoryId",
          pull_request.head_repository_github_id AS "githubRepoId",
          pull_request.head_repository_full_name AS "fullName"
        FROM pull_request_detail pull_request
        WHERE pull_request.organization_id = ${organizationId}
          AND LOWER(pull_request.head_repository_full_name) IN (${names})
          AND pull_request.head_repository_github_id IS NOT NULL
      `),
      tx.$queryRaw<SessionRepositoryIdentityColumns[]>(Prisma.sql`
        SELECT DISTINCT
          NULL::text AS "repositoryId",
          repository.github_repo_id AS "githubRepoId",
          repository.repository_full_name AS "fullName"
        FROM github_observed_repository repository
        WHERE repository.organization_id = ${organizationId}
          AND repository.repository_full_name IN (${names})
          AND repository.verification_state = ${GitHubObservedRepositoryVerificationState.Verified}
          AND repository.github_repo_id IS NOT NULL
      `),
    ]);
    rows.push(
      ...publicChunk.map((row) => ({
        ...row,
        source: RepositoryIdentitySource.Public,
      })),
      ...pullRequestChunk.map((row) => ({
        ...row,
        source: RepositoryIdentitySource.PullRequestHead,
      })),
      ...observedChunk.map((row) => ({
        ...row,
        source: RepositoryIdentitySource.Observed,
      }))
    );
  }
  return rows;
}

export async function readLockedAuthorityRows(
  tx: Pick<AgentSessionUpsertTx, "$queryRaw">,
  organizationId: string,
  normalizedNames: readonly string[]
): Promise<SessionAuthoritySourceRow[]> {
  const installationRepositories: SessionRepositoryAuthorityRow[] = [];
  const publicRepositories: SessionRepositoryAuthorityRow[] = [];
  const pullRequestRepositories: SessionRepositoryAuthorityRow[] = [];
  const observedRepositories: SessionRepositoryAuthorityRow[] = [];
  for (const nameChunk of chunksOf(
    normalizedNames,
    REPOSITORY_NAME_QUERY_CHUNK_SIZE
  )) {
    const names = Prisma.join(nameChunk);
    const [installedChunk, publicChunk, pullRequestChunk, observedChunk] =
      await Promise.all([
        tx.$queryRaw<SessionRepositoryAuthorityRow[]>(Prisma.sql`
        SELECT
          repository.id,
          repository.github_repo_id AS "githubRepoId",
          repository.full_name AS "fullName",
          repository.default_branch_name AS "defaultBranchName",
          repository.default_branch_availability AS "defaultBranchAvailability",
          repository.default_branch_completeness AS "defaultBranchCompleteness",
          repository.default_branch_reason AS "defaultBranchReason",
          repository.default_branch_source AS "defaultBranchSource",
          repository.default_branch_mechanism AS "defaultBranchMechanism",
          repository.default_branch_trigger AS "defaultBranchTrigger",
          repository.default_branch_credential_type AS "defaultBranchCredentialType",
          repository.default_branch_credential_owner_id AS "defaultBranchCredentialOwnerId",
          repository.default_branch_observation_key AS "defaultBranchObservationKey",
          repository.default_branch_observed_at AS "defaultBranchObservedAt",
          repository.default_branch_event_at AS "defaultBranchEventAt"
        FROM github_installation_repositories repository
        INNER JOIN github_installations installation
          ON installation.id = repository.installation_id
        WHERE installation.organization_id = ${organizationId}
          AND installation.status = ${GitHubInstallationStatus.ACTIVE}::"GitHubInstallationStatus"
          AND repository.removed_at IS NULL
          AND LOWER(repository.full_name) IN (${names})
        FOR SHARE OF repository, installation
      `),
        tx.$queryRaw<SessionRepositoryAuthorityRow[]>(Prisma.sql`
        SELECT
          repository.id,
          repository.github_repo_id AS "githubRepoId",
          repository.full_name AS "fullName",
          repository.default_branch_name AS "defaultBranchName",
          repository.default_branch_availability AS "defaultBranchAvailability",
          repository.default_branch_completeness AS "defaultBranchCompleteness",
          repository.default_branch_reason AS "defaultBranchReason",
          repository.default_branch_source AS "defaultBranchSource",
          repository.default_branch_mechanism AS "defaultBranchMechanism",
          repository.default_branch_trigger AS "defaultBranchTrigger",
          repository.default_branch_credential_type AS "defaultBranchCredentialType",
          repository.default_branch_credential_owner_id AS "defaultBranchCredentialOwnerId",
          repository.default_branch_observation_key AS "defaultBranchObservationKey",
          repository.default_branch_observed_at AS "defaultBranchObservedAt",
          repository.default_branch_event_at AS "defaultBranchEventAt"
        FROM public_repositories repository
        WHERE repository.organization_id = ${organizationId}
          AND LOWER(repository.full_name) IN (${names})
        FOR SHARE OF repository
      `),
        tx.$queryRaw<SessionRepositoryAuthorityRow[]>(Prisma.sql`
        WITH candidate_authorities AS (
          SELECT
            pull_request.id,
            COALESCE(
              pull_request.head_repository_default_branch_event_at,
              pull_request.head_repository_default_branch_observed_at
            ) AS authority_at,
            MAX(COALESCE(
              pull_request.head_repository_default_branch_event_at,
              pull_request.head_repository_default_branch_observed_at
            )) OVER (
              PARTITION BY LOWER(pull_request.head_repository_full_name)
            ) AS latest_authority_at
          FROM pull_request_detail pull_request
          WHERE pull_request.organization_id = ${organizationId}
            AND LOWER(pull_request.head_repository_full_name) IN (${names})
            AND (
              pull_request.head_repository_default_branch_name IS NOT NULL
              OR pull_request.head_repository_default_branch_availability IS NOT NULL
              OR pull_request.head_repository_default_branch_completeness IS NOT NULL
              OR pull_request.head_repository_default_branch_reason IS NOT NULL
              OR pull_request.head_repository_default_branch_source IS NOT NULL
              OR pull_request.head_repository_default_branch_mechanism IS NOT NULL
              OR pull_request.head_repository_default_branch_trigger IS NOT NULL
              OR pull_request.head_repository_default_branch_credential_type IS NOT NULL
              OR pull_request.head_repository_default_branch_credential_owner_id IS NOT NULL
              OR pull_request.head_repository_default_branch_observation_key IS NOT NULL
              OR pull_request.head_repository_default_branch_observed_at IS NOT NULL
              OR pull_request.head_repository_default_branch_event_at IS NOT NULL
            )
        )
        SELECT
          pull_request.id,
          pull_request.head_repository_github_id AS "githubRepoId",
          pull_request.head_repository_full_name AS "fullName",
          pull_request.head_repository_default_branch_name AS "defaultBranchName",
          pull_request.head_repository_default_branch_availability AS "defaultBranchAvailability",
          pull_request.head_repository_default_branch_completeness AS "defaultBranchCompleteness",
          pull_request.head_repository_default_branch_reason AS "defaultBranchReason",
          pull_request.head_repository_default_branch_source AS "defaultBranchSource",
          pull_request.head_repository_default_branch_mechanism AS "defaultBranchMechanism",
          pull_request.head_repository_default_branch_trigger AS "defaultBranchTrigger",
          pull_request.head_repository_default_branch_credential_type AS "defaultBranchCredentialType",
          pull_request.head_repository_default_branch_credential_owner_id AS "defaultBranchCredentialOwnerId",
          pull_request.head_repository_default_branch_observation_key AS "defaultBranchObservationKey",
          pull_request.head_repository_default_branch_observed_at AS "defaultBranchObservedAt",
          pull_request.head_repository_default_branch_event_at AS "defaultBranchEventAt"
        FROM pull_request_detail pull_request
        INNER JOIN candidate_authorities candidate
          ON candidate.id = pull_request.id
        WHERE candidate.authority_at IS NULL
          OR candidate.authority_at = candidate.latest_authority_at
        FOR SHARE OF pull_request
      `),
        tx.$queryRaw<SessionRepositoryAuthorityRow[]>(Prisma.sql`
        SELECT
          repository.id,
          repository.github_repo_id AS "githubRepoId",
          repository.repository_full_name AS "fullName",
          repository.default_branch_name AS "defaultBranchName",
          repository.default_branch_availability AS "defaultBranchAvailability",
          repository.default_branch_completeness AS "defaultBranchCompleteness",
          repository.default_branch_reason AS "defaultBranchReason",
          repository.default_branch_source AS "defaultBranchSource",
          repository.default_branch_mechanism AS "defaultBranchMechanism",
          repository.default_branch_trigger AS "defaultBranchTrigger",
          repository.default_branch_credential_type AS "defaultBranchCredentialType",
          repository.default_branch_credential_owner_id AS "defaultBranchCredentialOwnerId",
          repository.default_branch_observation_key AS "defaultBranchObservationKey",
          repository.default_branch_observed_at AS "defaultBranchObservedAt",
          repository.default_branch_event_at AS "defaultBranchEventAt"
        FROM github_observed_repository repository
        WHERE repository.organization_id = ${organizationId}
          AND repository.repository_full_name IN (${names})
          AND repository.verification_state = ${GitHubObservedRepositoryVerificationState.Verified}
          AND repository.github_repo_id IS NOT NULL
        FOR SHARE OF repository
      `),
      ]);
    installationRepositories.push(...installedChunk);
    publicRepositories.push(...publicChunk);
    pullRequestRepositories.push(...pullRequestChunk);
    observedRepositories.push(...observedChunk);
  }
  return [
    ...installationRepositories.map((repository) => ({
      repository,
      repositoryId: repository.id,
      source: RepositoryIdentitySource.Installation,
    })),
    ...publicRepositories.map((repository) => ({
      repository,
      repositoryId: null,
      source: RepositoryIdentitySource.Public,
    })),
    ...pullRequestRepositories.map((repository) => ({
      repository,
      repositoryId: null,
      source: RepositoryIdentitySource.PullRequestHead,
    })),
    ...observedRepositories.map((repository) => ({
      repository,
      repositoryId: null,
      source: RepositoryIdentitySource.Observed,
    })),
  ];
}

export const RepositoryIdentitySource = {
  Installation: "installation",
  Public: "public",
  PullRequestHead: "pull_request_head",
  Observed: "observed",
} as const;
export type RepositoryIdentitySource =
  (typeof RepositoryIdentitySource)[keyof typeof RepositoryIdentitySource];

type SessionRepositoryIdentityColumns = Omit<
  SessionRepositoryIdentityRow,
  "source"
>;
