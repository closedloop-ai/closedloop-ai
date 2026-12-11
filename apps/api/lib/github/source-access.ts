import { GitHubInstallationStatus } from "@repo/api/src/types/github";
import { Prisma } from "@repo/database";

export function sourceVisibleArtifactWhere(
  organizationId?: string
): Prisma.ArtifactWhereInput {
  return {
    OR: [
      { githubIssueMirror: { is: null } },
      {
        githubIssueMirror: {
          is: sourceVisibleIssueMirrorWhere(organizationId),
        },
      },
    ],
  };
}

export function sourceVisibleArtifactSql(
  artifactId: Prisma.Sql,
  organizationId: string
): Prisma.Sql {
  return Prisma.sql`NOT EXISTS (
    SELECT 1 FROM github_issue_mirrors gm
    LEFT JOIN github_installation_repositories gr ON gr.id = gm.repository_id
    LEFT JOIN github_installations gi ON gi.id = gr.installation_id
    WHERE gm.artifact_id = ${artifactId}
      AND (gm.organization_id <> ${organizationId}::uuid
        OR gm.source_access_lost_at IS NOT NULL
        OR gr.id IS NULL OR gr.removed_at IS NOT NULL
        OR gi.id IS NULL OR gi.organization_id IS DISTINCT FROM ${organizationId}::uuid
        OR gi.status <> ${GitHubInstallationStatus.Active}::"GitHubInstallationStatus")
  )`;
}

export function sourceVisibleProjectWhere(
  organizationId?: string
): Prisma.ProjectWhereInput {
  return {
    OR: [
      { githubProjectMirror: { is: null } },
      {
        githubProjectMirror: {
          is: {
            ...(organizationId ? { organizationId } : {}),
            installation: {
              ...(organizationId ? { organizationId } : {}),
              status: GitHubInstallationStatus.Active,
            },
          },
        },
      },
    ],
  };
}
export function sourceVisibleProjectSql(
  projectId: Prisma.Sql,
  organizationId: string
): Prisma.Sql {
  return Prisma.sql`NOT EXISTS (
    SELECT 1 FROM github_project_mirrors gp
    LEFT JOIN github_installations gi ON gi.id = gp.installation_id
    WHERE gp.project_id = ${projectId}
      AND (gp.organization_id <> ${organizationId}::uuid OR gi.id IS NULL
        OR gi.organization_id IS DISTINCT FROM ${organizationId}::uuid
        OR gi.status <> ${GitHubInstallationStatus.Active}::"GitHubInstallationStatus")
  )`;
}

export function sourceVisibleArtifactLinkWhere(
  organizationId: string
): Prisma.ArtifactLinkWhereInput {
  return {
    source: {
      is: { organizationId, AND: [sourceVisibleArtifactWhere(organizationId)] },
    },
    target: {
      is: { organizationId, AND: [sourceVisibleArtifactWhere(organizationId)] },
    },
  };
}

export function sourceVisibleIssueMirrorWhere(
  organizationId?: string
): Prisma.GitHubIssueMirrorWhereInput {
  return {
    ...(organizationId ? { organizationId } : {}),
    sourceAccessLostAt: null,
    repository: {
      removedAt: null,
      installation: {
        ...(organizationId ? { organizationId } : {}),
        status: GitHubInstallationStatus.Active,
      },
    },
  };
}
