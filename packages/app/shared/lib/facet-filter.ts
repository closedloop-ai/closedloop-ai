import type {
  FilterMenuGroup,
  TableFiltersController,
  TableFiltersState,
  TableFiltersViewModel,
} from "@repo/design-system/components/ui/table-filters";
import { toggleListValue } from "./toggle-list-value";

export const EMPTY_TABLE_FILTERS_STATE: TableFiltersState = {
  assigneeIds: [],
  assignToMe: false,
  hideCompletedItems: false,
  favoritesOnly: false,
  statuses: [],
  priorities: [],
  date: null,
  tagIds: [],
};

export const NOOP_TABLE_FILTERS_CONTROLLER: TableFiltersController = {
  filters: EMPTY_TABLE_FILTERS_STATE,
  toggleAssignee: () => undefined,
  toggleAssignToMe: () => undefined,
  toggleHideCompletedItems: () => undefined,
  toggleFavoritesOnly: () => undefined,
  toggleStatus: () => undefined,
  togglePriority: () => undefined,
  setDateFilter: () => undefined,
  toggleTag: () => undefined,
  clearCategoryFilter: () => undefined,
  clearAllFilters: () => undefined,
  activeChips: [],
};

export function toggleFacetValue(values: string[], value: string): string[] {
  return toggleListValue(values, value);
}

export function buildFacetOnlyFiltersViewModel(
  facetGroups: readonly FilterMenuGroup[] | undefined
): TableFiltersViewModel {
  return {
    teamMembers: [],
    statusOptions: [],
    priorityOptions: [],
    hideQuickToggles: true,
    facetGroups: facetGroups ? [...facetGroups] : undefined,
  };
}
