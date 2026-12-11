import { gitHubProjectSourceItemsPageSchema } from "@repo/api/src/types/github-project-source-items";
import { GitHubInstallationStatus, Prisma, withDb } from "@repo/database";
import {
  sourceVisibleArtifactSql,
  sourceVisibleProjectWhere,
} from "@/lib/github/source-access";

export const githubProjectSourceItemsService = {
  async read(organizationId: string, projectId: string, afterItemId?: string) {
    const project = await withDb((db) =>
      db.project.findFirst({
        where: {
          id: projectId,
          organizationId,
          AND: [sourceVisibleProjectWhere(organizationId)],
          githubProjectMirror: { isNot: null },
        },
        select: { id: true, githubProjectMirror: { select: { state: true } } },
      })
    );
    if (!project) {
      return null;
    }
    const rows = await withDb((db) =>
      db.$queryRaw<
        {
          itemId: string;
          artifactId: string | null;
          artifactSlug: string | null;
          providerMetadata: unknown;
          values: unknown;
        }[]
      >(Prisma.sql`
   SELECT item.value->>'id' AS "itemId",a.id AS "artifactId",a.slug AS "artifactSlug",
     item.value-'fieldValues' AS "providerMetadata",
     COALESCE((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('fieldId',v.value#>>'{field,id}','customFieldId',cf.id,'providerMetadata',v.value)))
       FROM jsonb_array_elements(COALESCE(item.value#>'{fieldValues,nodes}','[]'::jsonb)) v(value)
       LEFT JOIN github_project_field_mirrors f ON f.project_mirror_id=m.id AND f.provider_field_id=v.value#>>'{field,id}' AND f.deleted_at IS NULL
       LEFT JOIN custom_fields cf ON cf.id=f.custom_field_id AND cf.organization_id=m.organization_id
       WHERE v.value#>>'{field,id}' IS NOT NULL),'[]'::jsonb) AS values
   FROM github_project_mirrors m
   JOIN github_installations installation ON installation.id=m.installation_id AND installation.organization_id=m.organization_id AND installation.status=${GitHubInstallationStatus.ACTIVE}::"GitHubInstallationStatus"
   CROSS JOIN LATERAL jsonb_array_elements(COALESCE(m.source#>'{items,nodes}','[]'::jsonb)) item(value)
   LEFT JOIN github_issue_mirrors issue ON issue.organization_id=m.organization_id AND issue.host=m.host AND issue.node_id=item.value#>>'{content,id}'
   LEFT JOIN artifacts a ON a.id=issue.artifact_id AND a.organization_id=m.organization_id
   WHERE m.organization_id=${organizationId}::uuid AND m.project_id=${projectId}::uuid
     AND (${afterItemId ?? null}::text IS NULL OR item.value->>'id'>${afterItemId ?? null})
     AND (issue.id IS NULL OR ${sourceVisibleArtifactSql(Prisma.sql`a.id`, organizationId)})
   ORDER BY item.value->>'id' LIMIT ${sourceItemPageSize + 1}`)
    );
    const hasMore = rows.length > sourceItemPageSize;
    const items = rows.slice(0, sourceItemPageSize).map((row) => ({
      itemId: row.itemId,
      ...(row.artifactId ? { artifactId: row.artifactId } : {}),
      ...(row.artifactSlug ? { artifactSlug: row.artifactSlug } : {}),
      providerMetadata: row.providerMetadata,
      values: row.values,
    }));
    const nextItemId = items.at(-1)?.itemId;
    return gitHubProjectSourceItemsPageSchema.parse({
      ...(project.githubProjectMirror
        ? { state: project.githubProjectMirror.state }
        : {}),
      items,
      hasMore,
      ...(hasMore ? { nextItemId } : {}),
    });
  },
};

const sourceItemPageSize = 50;
