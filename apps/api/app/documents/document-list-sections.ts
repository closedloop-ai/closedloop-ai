import {
  ArtifactGroupByMode,
  type ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import type { AssignedTreeSort } from "@repo/api/src/types/assigned-tree-sort";
import { AssignedTreeSortKey } from "@repo/api/src/types/assigned-tree-sort";
import { Prisma, withDb } from "@repo/database";
import { sectionOrderColumnsSql } from "@/lib/artifact-section-order-sql";
import {
  type ArtifactSectionPage,
  artifactRenderableSectionProjection,
  artifactSectionSizesSql,
  artifactSectionSliceSql,
  assembleArtifactSectionPage,
  planArtifactSectionPage,
} from "@/lib/artifact-section-page";
import { artifactAssigneeSortJoinSql } from "@/lib/artifact-sort-key-sql";
import { documentListRowOrderBySql } from "./document-list-sort";

export async function resolveDocumentSectionPage(input: {
  candidateIds: readonly string[];
  organizationId: string;
  groupBy: Exclude<ArtifactGroupByMode, typeof ArtifactGroupByMode.None>;
  ordering: ArtifactSectionOrdering;
  pageIndex: number;
  pageSize: number;
  sort?: AssignedTreeSort;
}): Promise<ArtifactSectionPage> {
  if (input.candidateIds.length === 0) {
    return { ids: [], rowsBefore: 0, sections: [], total: 0, totalPages: 0 };
  }
  const renderable = renderableDocumentsCteSql(input);
  return await withDb(async (db) => {
    const sizes = await db.$queryRaw<
      Array<{ section_value: string | null; size: number }>
    >(artifactSectionSizesSql(renderable, input.groupBy, input.ordering));
    const planned = planArtifactSectionPage(
      sizes,
      input.pageIndex,
      input.pageSize
    );
    if (planned.slices.length === 0) {
      return assembleArtifactSectionPage(planned, []);
    }
    const rows = await db.$queryRaw<Array<{ id: string; ordinal: number }>>(
      artifactSectionSliceSql(renderable, planned.slices)
    );
    return assembleArtifactSectionPage(planned, rows);
  });
}

function renderableDocumentsCteSql(input: {
  candidateIds: readonly string[];
  organizationId: string;
  groupBy: Exclude<ArtifactGroupByMode, typeof ArtifactGroupByMode.None>;
  ordering: ArtifactSectionOrdering;
  sort?: AssignedTreeSort;
}): Prisma.Sql {
  const assigneeJoin = artifactAssigneeSortJoinSql(
    input.groupBy === ArtifactGroupByMode.Assignee ||
      input.sort?.key === AssignedTreeSortKey.Assignee
  );
  return Prisma.sql`
    WITH renderable AS (
      SELECT
        a.id,
        ${artifactRenderableSectionProjection({
          groupBy: input.groupBy,
          ordering: input.ordering,
          rowOrderBySql: documentListRowOrderBySql(input.sort),
        })}
        ${sectionOrderColumnsSql(input.groupBy)}
      FROM artifacts a
      ${assigneeJoin}
      WHERE a.id = ANY(${[...input.candidateIds]}::uuid[])
        AND a.organization_id = ${input.organizationId}::uuid
    )`;
}
