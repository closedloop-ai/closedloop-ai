import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import { GitHubInstallationStatus, Prisma, withDb } from "@repo/database";

type CoveringInstallationRow = { installationId: string };

type InstallationRepositoryIdRow = { id: string };

export async function findCoveringInstallation(
  organizationId: string,
  repositoryFullName: string
): Promise<CoveringInstallationRow | null> {
  const normalized = normalizeRepoFullName(repositoryFullName);
  const rows = await withDb((db) =>
    db.$queryRaw<CoveringInstallationRow[]>(Prisma.sql`
      SELECT installation.installation_id AS "installationId"
      FROM github_installation_repositories repository
      INNER JOIN github_installations installation
        ON installation.id = repository.installation_id
      WHERE installation.organization_id = ${organizationId}
        AND installation.status = ${GitHubInstallationStatus.ACTIVE}::"GitHubInstallationStatus"
        AND repository.removed_at IS NULL
        AND LOWER(repository.full_name) = ${normalized}
      LIMIT 1
    `)
  );
  return rows[0] ?? null;
}

export async function findInstallationRepositoryId(
  organizationId: string,
  repositoryFullName: string
): Promise<string | null> {
  const normalized = normalizeRepoFullName(repositoryFullName);
  const rows = await withDb((db) =>
    db.$queryRaw<InstallationRepositoryIdRow[]>(Prisma.sql`
      SELECT repository.id
      FROM github_installation_repositories repository
      INNER JOIN github_installations installation
        ON installation.id = repository.installation_id
      WHERE installation.organization_id = ${organizationId}
        AND repository.removed_at IS NULL
        AND LOWER(repository.full_name) = ${normalized}
      LIMIT 1
    `)
  );
  return rows[0]?.id ?? null;
}
