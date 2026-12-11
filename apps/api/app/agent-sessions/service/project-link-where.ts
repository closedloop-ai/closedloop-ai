import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { Prisma } from "@repo/database";

export function sessionProjectCountsSql(
  organizationId: string,
  sessionPopulationSql: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`
    SELECT pair.project_id AS "projectId",
           pair.project_name AS "projectName",
           count(*)::int AS "sessionCount"
      FROM (
        SELECT DISTINCT doc.project_id, project.name AS project_name, link.source_id
          FROM artifact_links AS link
          JOIN artifacts AS doc
            ON doc.id = link.target_id
           AND doc.type = ${ArtifactType.Document}::"ArtifactType"
          JOIN projects AS project
            ON project.id = doc.project_id
           AND project.organization_id = ${organizationId}::uuid
         WHERE link.organization_id = ${organizationId}::uuid
           AND link.link_type = ${LinkType.RelatesTo}::"LinkType"
           AND link.source_id IN (${sessionPopulationSql})
      ) AS pair
     GROUP BY pair.project_id, pair.project_name
  `;
}
