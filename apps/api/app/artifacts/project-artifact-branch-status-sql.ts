import {
  type ProjectArtifactBoardFilters,
  ProjectArtifactBoardKind,
} from "@repo/api/src/types/project-artifact-board-page";
import { ArtifactType, Prisma } from "@repo/database";
import { branchSelectedPullRequestLateralSql } from "@/app/branches/branch-associated-pull-request-sql";
import { branchListStatusSql } from "@/app/branches/branch-list-sql/branch-list-dimension-sql";

export function selectedPullRequestBranchStatusSql(
  artifact: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`COALESCE((
    SELECT ${branchListStatusSql()}
    FROM LATERAL (
      SELECT ${artifact}.id, ${artifact}.organization_id, ${artifact}.status
    ) a
    INNER JOIN branch_detail b ON b.artifact_id = a.id
    LEFT JOIN LATERAL (${branchSelectedPullRequestLateralSql()})
      selected_pull_request ON TRUE
  ), ${artifact}.status)`;
}

export function projectArtifactBoardStatusSql(
  artifact: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`CASE
    WHEN ${artifact}.type = ${ArtifactType.BRANCH}::"ArtifactType"
      THEN ${projectArtifactBranchStatusSql(artifact)}
    ELSE ${artifact}.status
  END`;
}

export function projectArtifactBranchStatusSql(
  artifact: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`COALESCE(${BOARD_BRANCH_STATUS_MAP_SQL} ->> ${artifact}.id::text, ${artifact}.status)`;
}

const BOARD_BRANCH_STATUS_MAP_SQL = Prisma.sql`status_map.statuses`;

/**
 * The Board reads Branch statuses unless its kind filter keeps no Branch and
 * nothing hides completed items.
 */
export function boardFiltersReadBranchStatus(
  filters: ProjectArtifactBoardFilters | undefined
): boolean {
  const kinds = filters?.kinds;
  return (
    filters?.hideCompletedItems === true ||
    !kinds?.length ||
    kinds.includes(ProjectArtifactBoardKind.Branch)
  );
}

/**
 * ISS-13822: the lane count filters descendants as well as roots, so a
 * filter that reads a Branch's status (Hide completed, or a Branch status
 * facet) needs every Branch's derived status, not only the roots'. A status
 * facet on other kinds keeps no Branch, whatever its status.
 */
export function boardFiltersReadDescendantStatus(
  filters: ProjectArtifactBoardFilters | undefined
): boolean {
  return (
    filters?.hideCompletedItems === true ||
    (filters?.kindStatuses ?? []).some(
      (entry) => entry.kind === ProjectArtifactBoardKind.Branch
    )
  );
}

/**
 * The `status_map.statuses` value: each project Branch's list status keyed by
 * artifact id, as one jsonb scalar subquery.
 */
export function boardBranchStatusMapSql(
  organizationId: string,
  projectId: string,
  includeDescendants: boolean
): Prisma.Sql {
  return Prisma.sql`SELECT COALESCE(
      jsonb_object_agg(a.id::text, ${selectedPullRequestBranchStatusSql(Prisma.sql`a`)}),
      '{}'::jsonb
    )
    FROM artifacts a
    WHERE a.organization_id = ${organizationId}::uuid
      AND a.project_id = ${projectId}::uuid
      AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
      AND (${includeDescendants} OR a.canonical_parent_id IS NULL)`;
}
