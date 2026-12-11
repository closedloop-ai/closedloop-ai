import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import {
  type ProjectArtifactTotals,
  ProjectTreeCategory,
} from "@repo/api/src/types/project-tree";
import {
  MATCHING_TOTAL_PENDING,
  MATCHING_TOTAL_UNAVAILABLE,
  type MatchingTotal,
  MatchingTotalPhase,
  resolveMatchingTotal,
} from "@repo/app/shared/lib/matching-total";
import type { ProjectArtifactListProps } from "../components/project-artifact-list-props";
import {
  type ProjectArtifactReadModel,
  projectArtifactHierarchyComplete,
} from "./project-artifact-read-model";

export type ProjectArtifactCategory = NonNullable<
  ProjectArtifactListProps["category"]
>;

const CATEGORY_TOTAL_KEY: Readonly<
  Record<ProjectArtifactCategory, keyof ProjectArtifactTotals>
> = {
  all: "all",
  documents: ProjectTreeCategory.Prds,
  issues: ProjectTreeCategory.Features,
  plans: ProjectTreeCategory.Plans,
  branches: ProjectTreeCategory.Branches,
};

export function isDocumentOnlyProjectCategory(
  category: ProjectArtifactCategory
): boolean {
  return DOCUMENT_ONLY_CATEGORY[category];
}

const DOCUMENT_ONLY_CATEGORY: Readonly<
  Record<ProjectArtifactCategory, boolean>
> = {
  all: false,
  documents: true,
  issues: true,
  plans: true,
  branches: false,
};

export function projectArtifactMatchingTotal({
  category,
  failed,
  filtersActive,
  loading,
  matchingCount,
  model,
  summary,
}: {
  category: ProjectArtifactCategory;
  failed: boolean;
  filtersActive: boolean;
  loading: boolean;
  matchingCount: number;
  model: ProjectArtifactReadModel;
  summary:
    | { data?: DocumentListSummary; isError: boolean; isLoading: boolean }
    | undefined;
}): MatchingTotal {
  if (failed) {
    return MATCHING_TOTAL_UNAVAILABLE;
  }
  if (loading) {
    return MATCHING_TOTAL_PENDING;
  }
  if (!model.truncation && projectArtifactHierarchyComplete(model)) {
    return { phase: MatchingTotalPhase.Exact, total: matchingCount };
  }
  if (!filtersActive) {
    return resolveMatchingTotal({
      total: model.artifactTotals?.[CATEGORY_TOTAL_KEY[category]],
    });
  }
  if (summary) {
    return resolveMatchingTotal({
      failed: summary.isError,
      pending: summary.isLoading,
      total: summary.data?.total,
    });
  }
  return MATCHING_TOTAL_UNAVAILABLE;
}
