import {
  type ProjectArtifactTotals,
  ProjectTreeCategory,
} from "@repo/api/src/types/project-tree";
import { Prisma, withDb } from "@repo/database";
import { sourceVisibleArtifactSql } from "@/lib/github/source-access";
import { projectTreeCategoryPredicate } from "./tree-category-filter";

export async function readProjectArtifactTotals(
  projectId: string,
  organizationId: string
): Promise<ProjectArtifactTotals> {
  const [row] = await withDb((db) =>
    db.$queryRaw<ProjectArtifactTotalsRow[]>(Prisma.sql`
      SELECT
        COUNT(*)::int AS "all",
        COUNT(*) FILTER (WHERE ${projectTreeCategoryPredicate(ProjectTreeCategory.Prds)})::int AS "prds",
        COUNT(*) FILTER (WHERE ${projectTreeCategoryPredicate(ProjectTreeCategory.Features)})::int AS "features",
        COUNT(*) FILTER (WHERE ${projectTreeCategoryPredicate(ProjectTreeCategory.Plans)})::int AS "plans",
        COUNT(*) FILTER (WHERE ${projectTreeCategoryPredicate(ProjectTreeCategory.Branches)})::int AS "branches"
      FROM artifacts a
      WHERE a.project_id = ${projectId}::uuid
        AND a.organization_id = ${organizationId}::uuid
        AND ${sourceVisibleArtifactSql(Prisma.sql`a.id`, organizationId)}
    `)
  );
  return {
    all: row?.all ?? 0,
    [ProjectTreeCategory.Prds]: row?.prds ?? 0,
    [ProjectTreeCategory.Features]: row?.features ?? 0,
    [ProjectTreeCategory.Plans]: row?.plans ?? 0,
    [ProjectTreeCategory.Branches]: row?.branches ?? 0,
  };
}

export function isFirstProjectTreeRead(options: {
  childCursor?: string;
  parentArtifactId?: string;
  rootCursor?: string;
}): boolean {
  return !(
    options.childCursor ||
    options.parentArtifactId ||
    options.rootCursor
  );
}

type ProjectArtifactTotalsRow = {
  all: number;
  prds: number;
  features: number;
  plans: number;
  branches: number;
};
