import {
  ProjectTreeCategory,
  type ProjectTreeResponse,
} from "@repo/api/src/types/project-tree";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";

export function resolveProjectArtifactsTruncationNote(
  treeData: Pick<ProjectTreeResponse, "truncation"> | null | undefined,
  noun: string
): string | null {
  const included = resolveTruncationAnchorCount(treeData);
  if (included === null) {
    return null;
  }
  return `Counted from the first ${included} ${noun} in this project.`;
}

function resolveTruncationAnchorCount(
  treeData: Pick<ProjectTreeResponse, "truncation"> | null | undefined
): string | null {
  const truncation = treeData?.truncation;
  if (!truncation || truncation.reasons.length === 0) {
    return null;
  }
  return truncation.anchorsIncluded.toLocaleString();
}

export function toProjectTreeCategory(
  filterCategory: FilterCategory
): ProjectTreeCategory | null {
  switch (filterCategory) {
    case "all":
      return null;
    case "documents":
      return ProjectTreeCategory.Prds;
    case "features":
      return ProjectTreeCategory.Features;
    case "plans":
      return ProjectTreeCategory.Plans;
    case "branches":
      return ProjectTreeCategory.Branches;
    default: {
      const exhaustive: never = filterCategory;
      return exhaustive;
    }
  }
}
