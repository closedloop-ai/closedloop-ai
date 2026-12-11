import {
  ArtifactSubtype,
  type ArtifactSubtypeInput,
} from "@repo/api/src/types/artifact";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";

export const FILTER_CATEGORY_SUBTYPES: Record<
  FilterCategory,
  readonly [ArtifactSubtypeInput, ...ArtifactSubtypeInput[]] | null
> = {
  all: null,
  branches: null,
  documents: [ArtifactSubtype.Prd],
  features: [ArtifactSubtype.Feature],
  plans: [ArtifactSubtype.ImplementationPlan],
};

export function filterCategorySubtypes(
  category: FilterCategory
): readonly [ArtifactSubtypeInput, ...ArtifactSubtypeInput[]] | null {
  return FILTER_CATEGORY_SUBTYPES[category];
}
