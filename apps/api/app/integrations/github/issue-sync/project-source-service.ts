import { gitHubProjectSourcePageSchema } from "@repo/api/src/types/github-project-source";
import { GitHubInstallationStatus, withDb } from "@repo/database";

export const githubProjectSourceService = {
  async read(organizationId: string, projectId: string, afterFieldId?: string) {
    const rows = await withDb(
      (db) => db.$queryRaw<
        { project: unknown; facts: unknown; fields: unknown }[]
      >`
      SELECT jsonb_build_object('host',m.host,'nodeId',m.node_id,'ownerId',m.owner_id,
        'projectId',m.project_id,'url',m.url,'state',m.state) AS project,
        m.source - 'items' - 'fields' - 'repositoryIds' AS facts,
        COALESCE((SELECT jsonb_agg(f.value ORDER BY f.value->>'id') FROM
          (SELECT value FROM jsonb_array_elements(COALESCE(m.source->'fields'->'nodes','[]'::jsonb))
           WHERE (${afterFieldId ?? null}::text IS NULL OR value->>'id' > ${afterFieldId ?? null})
           ORDER BY value->>'id' LIMIT ${sourceFieldPageSize + 1}) f),'[]'::jsonb) AS fields
      FROM github_project_mirrors m
      JOIN github_installations i ON i.id=m.installation_id AND i.organization_id=m.organization_id AND i.status=${GitHubInstallationStatus.ACTIVE}::"GitHubInstallationStatus"
      JOIN projects p ON p.id=m.project_id AND p.organization_id=m.organization_id
      WHERE m.organization_id=${organizationId}::uuid AND m.project_id=${projectId}::uuid
      LIMIT 1`
    );
    const row = rows[0];
    if (!row) {
      return null;
    }
    const page = gitHubProjectSourcePageSchema.parse({
      ...row,
      hasMore: false,
    });
    const hasMore = page.fields.length > sourceFieldPageSize;
    const fields = page.fields.slice(0, sourceFieldPageSize);
    const nextFieldId = fields.at(-1)?.id;
    const fieldIds = fields.flatMap((field) =>
      typeof field.id === "string" ? [field.id] : []
    );
    const bindings = fieldIds.length
      ? await withDb(
          (db) =>
            db.$queryRaw<
              { providerFieldId: string; customFieldId: string }[]
            >`SELECT f.provider_field_id AS "providerFieldId",f.custom_field_id AS "customFieldId" FROM github_project_field_mirrors f JOIN github_project_mirrors m ON m.id=f.project_mirror_id JOIN custom_fields cf ON cf.id=f.custom_field_id AND cf.organization_id=m.organization_id WHERE m.organization_id=${organizationId}::uuid AND m.project_id=${projectId}::uuid AND f.deleted_at IS NULL AND f.provider_field_id=ANY(${fieldIds}::text[])`
        )
      : [];
    return gitHubProjectSourcePageSchema.parse({
      ...page,
      fields,
      fieldBindings: Object.fromEntries(
        bindings.map((row) => [
          row.providerFieldId,
          { customFieldId: row.customFieldId },
        ])
      ),
      hasMore,
      ...(hasMore && typeof nextFieldId === "string" ? { nextFieldId } : {}),
    });
  },
};

const sourceFieldPageSize = 50;
