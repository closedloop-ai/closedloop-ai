import type { Priority } from "@repo/api/src/types/common";
import type { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import type { ArtifactStatusFacetValue } from "@repo/app/documents/lib/artifact-status-facet-value";
import type {
  TableFiltersController,
  TableFiltersState,
  TableFiltersViewModel,
} from "@repo/design-system/components/ui/table-filters";

export type PriorityFacetValue = Priority | typeof PRIORITY_UNSET_VALUE;

export type DocumentTableFiltersState = TableFiltersState<
  ArtifactStatusFacetValue,
  PriorityFacetValue
>;

export type DocumentTableFiltersController = TableFiltersController<
  ArtifactStatusFacetValue,
  PriorityFacetValue
>;

export type DocumentTableFiltersViewModel = TableFiltersViewModel<
  ArtifactStatusFacetValue,
  PriorityFacetValue
>;
