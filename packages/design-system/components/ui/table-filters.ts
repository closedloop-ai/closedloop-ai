import type { ReactNode } from "react";


export const TableDatePreset = {
  Last24h: "LAST_24H",
  Last7d: "LAST_7D",
  Last30d: "LAST_30D",
  Last3m: "LAST_3M",
  Custom: "CUSTOM",
} as const;

export type TableDatePreset =
  (typeof TableDatePreset)[keyof typeof TableDatePreset];

export const TABLE_DATE_PRESET_LABELS: Record<TableDatePreset, string> = {
  [TableDatePreset.Last24h]: "Last 24 hours",
  [TableDatePreset.Last7d]: "Last 7 days",
  [TableDatePreset.Last30d]: "Last 30 days",
  [TableDatePreset.Last3m]: "Last 3 months",
  [TableDatePreset.Custom]: "Custom range",
};

export const TableDateFilterField = {
  CreatedAt: "CREATED_AT",
  UpdatedAt: "UPDATED_AT",
} as const;

export type TableDateFilterField =
  (typeof TableDateFilterField)[keyof typeof TableDateFilterField];

export type TableDateFilter = {
  field: TableDateFilterField;
  preset: TableDatePreset;
  startDate?: Date;
  endDate?: Date;
};

export type TableFiltersState<
  TStatus extends string = string,
  TPriority extends string = string,
> = {
  assigneeIds: string[];
  assignToMe: boolean;
  hideCompletedItems: boolean;
  favoritesOnly: boolean;
  statuses: TStatus[];
  priorities: TPriority[];
  date: TableDateFilter | null;
  tagIds: string[];
};

export type TableFilterCategory =
  | "assignee"
  | "status"
  | "priority"
  | "date"
  | "hideCompleted"
  | "favorites"
  | "tags";

export type TableFilterChip = {
  category: TableFilterCategory;
  label: string;
};

export type TableFilterCurrentUser = {
  id: string;
  name: string;
  avatarUrl?: string;
};

export type TableFilterOption<TValue extends string = string> = {
  id: TValue;
  label: string;
  content?: ReactNode;
  sectionLabel?: string;
  count?: number;
  avatarUrl?: string;
  color?: string;
  searchText?: string;
};

export type TableFilterDatePresetOption = {
  value: TableDatePreset;
  label: string;
};

export type FilterFacetGroup<TValue extends string = string> = {
  kind?: "options";
  id: string;
  label: string;
  options: TableFilterOption<TValue>[];
  selectedValues: TValue[];
  onToggle: (value: TValue) => void;
  submenuClassName?: string;
  onSearchChange?: (search: string) => void;
  emptyLabel?: string;
};

export type FilterRangeGroup = {
  kind: "range";
  id: string;
  label: string;
  min?: number;
  max?: number;
  onChange: (next: { min?: number; max?: number }) => void;
  minPlaceholder?: string;
  maxPlaceholder?: string;
  submenuClassName?: string;
};

export type FilterMenuGroup<TValue extends string = string> =
  | FilterFacetGroup<TValue>
  | FilterRangeGroup;

export type TableFilterLabels = {
  filterButton?: string;
  filterSearchPlaceholder?: string;
  clearAll?: string;
  clear?: string;
  loading?: string;
  loadError?: string;
  noTags?: string;
  addFilter?: string;
  assignToMe?: string;
  hideCompletedItems?: string;
  favoritesOnly?: string;
  assignee?: string;
  status?: string;
  priority?: string;
  dates?: string;
  createdDate?: string;
  updatedDate?: string;
  tags?: string;
  unassigned?: string;
};

export type TableFiltersController<
  TStatus extends string = string,
  TPriority extends string = string,
> = {
  filters: TableFiltersState<TStatus, TPriority>;
  toggleAssignee: (id: string) => void;
  toggleAssignToMe: () => void;
  toggleHideCompletedItems: () => void;
  toggleFavoritesOnly: () => void;
  toggleStatus: (status: TStatus) => void;
  togglePriority: (priority: TPriority) => void;
  setDateFilter: (date: TableDateFilter | null) => void;
  toggleTag: (tagId: string) => void;
  clearCategoryFilter: (category: TableFilterCategory) => void;
  clearAllFilters: () => void;
  activeChips: TableFilterChip[];
};

export type TableFiltersViewModel<
  TStatus extends string = string,
  TPriority extends string = string,
> = {
  currentUser?: TableFilterCurrentUser | null;
  teamMembers: TableFilterOption[];
  teamMembersLoading?: boolean;
  teamMembersError?: string | null;
  statusOptions: TableFilterOption<TStatus>[];
  priorityOptions: TableFilterOption<TPriority>[];
  tagOptions?: TableFilterOption[];
  hideAssignee?: boolean;
  hidePriority?: boolean;
  showTags?: boolean;
  datePresets?: TableFilterDatePresetOption[];
  labels?: TableFilterLabels;
  hideQuickToggles?: boolean;
  hideCompletedToggle?: boolean;
  hideFavoritesToggle?: boolean;
  facetGroups?: FilterMenuGroup[];
  additionalFacetGroups?: FilterMenuGroup[];
};

export const TABLE_FILTER_DEFAULT_LABELS: Required<TableFilterLabels> = {
  filterButton: "Filter",
  filterSearchPlaceholder: "Filter...",
  clearAll: "Clear all",
  clear: "Clear",
  loading: "Loading...",
  loadError: "Could not load members",
  noTags: "No tags created yet",
  addFilter: "Add filter",
  assignToMe: "Assigned to me",
  hideCompletedItems: "Hide completed items",
  favoritesOnly: "My Favorites",
  assignee: "Assignee",
  status: "Status",
  priority: "Priority",
  dates: "Dates",
  createdDate: "Date Created",
  updatedDate: "Updated Date",
  tags: "Tags",
  unassigned: "Unassigned",
};
