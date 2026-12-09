import { Prisma } from "@repo/database";

export function normalizedRepositoryFullNameSql(
  fullName: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`lower(regexp_replace(regexp_replace(regexp_replace(btrim(${fullName}), '^/+|/+$', '', 'g'), '\\.git$', '', 'i'), '/+$', ''))`;
}

export function repositoryOwnedByArtifactOrganizationSql(
  repositoryAlias: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM github_installations repository_installation
    WHERE repository_installation.id = ${repositoryAlias}.installation_id
      AND repository_installation.organization_id = a.organization_id
  )`;
}
