import {
  ArtifactGroupByMode,
  type ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import type { AssignedTreeSort } from "@repo/api/src/types/assigned-tree-sort";
import { Prisma, withDb } from "@repo/database";
import { sectionOrderColumnsSql } from "@/lib/artifact-section-order-sql";
import {
  ARTIFACT_SECTION_PAGE_TX_TIMEOUT_MS,
  type ArtifactSectionPage,
  artifactRenderableSectionProjection,
  artifactSectionSizesSql,
  artifactSectionSliceSql,
  assembleArtifactSectionPage,
  planArtifactSectionPage,
} from "@/lib/artifact-section-page";
import type { TreeAnchorFilters } from "./assigned-artifact-tree-anchors";
import { distinctRootsCteSql } from "./assigned-artifact-tree-root-page";
import {
  assignedTreeRootOrderBySql,
  assignedTreeRootSortJoinSql,
} from "./assigned-tree-root-sort";

export type RootSectionPageInput = {
  assigneeId: string;
  organizationId: string;
  viewerUserId: string;
  groupBy: Exclude<ArtifactGroupByMode, typeof ArtifactGroupByMode.None>;
  ordering: ArtifactSectionOrdering;
  pageIndex: number;
  pageSize: number;
  filters?: TreeAnchorFilters;
  sort?: AssignedTreeSort;
};

export async function resolveRootSectionPage(
  input: RootSectionPageInput
): Promise<ArtifactSectionPage> {
  return await withDb((db) =>
    db.$transaction(
      async (tx) => {
        const sizes = await tx.$queryRaw<
          Array<{ section_value: string | null; size: number }>
        >(
          artifactSectionSizesSql(
            renderableRootsCteSql(input),
            input.groupBy,
            input.ordering
          )
        );
        const planned = planArtifactSectionPage(
          sizes,
          input.pageIndex,
          input.pageSize
        );
        if (planned.slices.length === 0) {
          return assembleArtifactSectionPage(planned, []);
        }
        const rows = await tx.$queryRaw<Array<{ id: string; ordinal: number }>>(
          artifactSectionSliceSql(renderableRootsCteSql(input), planned.slices)
        );
        return assembleArtifactSectionPage(planned, rows);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: ARTIFACT_SECTION_PAGE_TX_TIMEOUT_MS,
      }
    )
  );
}

function renderableRootsCteSql(input: RootSectionPageInput): Prisma.Sql {
  const assigneeJoin = assignedTreeRootSortJoinSql(
    input.sort,
    input.groupBy === ArtifactGroupByMode.Assignee
  );
  return Prisma.sql`
    ${distinctRootsCteSql(input)},
    renderable AS (
      SELECT
        a.id,
        ${artifactRenderableSectionProjection({
          groupBy: input.groupBy,
          ordering: input.ordering,
          rowOrderBySql: assignedTreeRootOrderBySql(input.sort),
        })}
        ${sectionOrderColumnsSql(input.groupBy)}
      FROM distinct_roots
      JOIN artifacts a ON a.id = distinct_roots.root_id
      ${assigneeJoin}
      -- Branches are not tasks (ISS-12463), and this used to exclude a
      -- BRANCH-typed root so a section header could not promise a row the
      -- board would drop. ISS-12756 excluded both non-task types from the
      -- climb that derives distinct_roots, so no branch reaches it and the
      -- predicate could no longer fire. Dropped for the reason the sibling
      -- renderable CTE dropped its copy: one place decides what is on this
      -- tree, and a second filter that can never match is the kind that rots.
    )`;
}
