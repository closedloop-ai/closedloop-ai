"use client";

import { ArtifactStatus as UniversalArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import type { TagColor } from "@repo/app/shared/components/tag-chip";
import { TAG_COLOR_PALETTE } from "@repo/app/shared/components/tag-color-picker";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { formatCost } from "@repo/app/shared/lib/format-utils";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import type { FilterMenuGroup } from "@repo/design-system/components/ui/filter-popover";
import {
  TABLE_FILTER_DEFAULT_LABELS,
  TableDateFilterField,
  TableDatePreset,
  type TableFilterCategory,
  type TableFiltersController,
  type TableFiltersViewModel,
} from "@repo/design-system/components/ui/filter-popover";
import {
  type MetricPolarity,
  MetricPolarity as MetricPolarityValue,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { TableCustomFieldDefinition as CustomFieldDefinition } from "@repo/design-system/components/ui/table-add-field-dialog";
import {
  ColumnAlignment,
  type ColumnDefinition,
  ColumnFieldKind,
  type ColumnWidthBounds,
} from "@repo/design-system/lib/column-registry";
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  genericArtifactFacetForKey,
  genericArtifactFilterKeys,
  genericArtifactStatusKeyLabel,
  genericArtifactStatusMatchesKey,
  genericArtifactStatusRank,
} from "../../generic-artifact-status";
import {
  ArtifactKind,
  type ArtifactSessionTrace,
  type GenericArtifact,
} from "../fixtures";
import type { ArtifactCreationConfig } from "./artifact-creation";
import type {
  ArtifactHierarchySpec,
  ArtifactProjectMoveConfig,
} from "./artifact-hierarchy-view";
import { ArtifactTypeIcons } from "./artifact-icons";
import { ARTIFACT_GROUP_NO_VALUE } from "./artifact-list-grouping";
import type { ArtifactListRememberedViewOptions } from "./artifact-list-remembered-view";

export type ArtifactListSummaryMetric = {
  delta: number;
  deltaPolarity: MetricPolarity;
  info: { how: string; what: string };
  key: string;
  label: string;
  value: string;
};

export type ArtifactListColumn = ColumnDefinition & {
  width: ColumnWidthBounds;
};

export type ArtifactListColumnExtension = ArtifactListColumn & {
  insertBefore?: string;
  filterOptions?: { id: string; label: string }[];
  onFilterSearchChange?: (search: string) => void;
  matchesFilter?: (
    artifact: GenericArtifact,
    selectedValues: readonly string[]
  ) => boolean;
  filterRange?: (artifact: GenericArtifact) => number;
  filterValues?: (artifact: GenericArtifact) => string[];
  emptyFilterOption?: { id: string; label: string };
  valueLabel?: (value: string, artifacts: readonly GenericArtifact[]) => string;
  groupValue?: (artifact: GenericArtifact) => string;
  renderCell: (artifact: GenericArtifact) => ReactNode;
  sortValue?: (artifact: GenericArtifact) => number | string;
  compare?: (
    left: GenericArtifact,
    right: GenericArtifact,
    direction: SortDirection
  ) => number;
};

export function columnWidthBounds(defaultWidthPx: number): ColumnWidthBounds {
  return { default: defaultWidthPx };
}

type ArtifactListHierarchyProps =
  | {
      hierarchy: ArtifactHierarchySpec;
      manualOrdering?: boolean;
    }
  | {
      hierarchy?: undefined;
      manualOrdering?: false;
    };

export type GenericArtifactListShellProps = ArtifactListHierarchyProps & {
  /** A host already fetches bounded pages and appends them to its rows. */
  showAllLoadedRows?: boolean;
  /** The sort already applied across the host's whole list result. */
  sourceSort?: { by: string; direction: SortDirection };
  addArtifactOpen?: boolean;
  additionalColumns?: readonly ArtifactListColumnExtension[];
  artifacts: readonly GenericArtifact[];
  boardRootOnly?: boolean;
  currentUser?: { id: string; name: string };
  controlledFavoriteIds?: ReadonlySet<string>;
  controlledFavoritesUnavailable?: boolean;
  controlledPendingFavoriteIds?: ReadonlySet<string>;
  controlledArtifacts?: boolean;
  persistenceKey?: string | null;
  rememberedView?: ArtifactListRememberedViewOptions;
  columnCapabilities?: Readonly<
    Record<
      string,
      { filterable?: boolean; groupable?: boolean; sortable?: boolean }
    >
  >;
  buildSummaryMetrics?: (
    artifacts: readonly GenericArtifact[]
  ) => ArtifactListSummaryMetric[];
  creationConfig?: ArtifactCreationConfig;
  dateFilterLabel?: string;
  defaultGroupBy?: string;
  defaultIdentityColumnWidth?: number;
  growIdentityColumn?: boolean;
  defaultVisibleColumnIds?: readonly string[];
  excludedColumnIds?: readonly string[];
  allowedExtensionFilterIds?: readonly string[];
  allowedVisibleColumnIds?: readonly string[];
  allowedSortColumnIds?: readonly string[];
  allowedGroupColumnIds?: readonly string[];
  filterStateMask?: (filters: ArtifactFilters) => ArtifactFilters;
  hiddenColumnIds?: readonly string[];
  retiredColumnIds?: readonly string[];
  columnTooltips?: Readonly<Record<string, string | null>>;
  projectMove?: ArtifactProjectMoveConfig;
  inlineCreate?: {
    onActivate?: () => void;
    enabled?: boolean;
    label?: string;
  };
  introducedColumnIds?: readonly string[];
  legacyColumnAliases?: Readonly<Record<string, readonly string[]>>;
  legacyMetricAliases?: Readonly<Record<string, readonly string[]>>;
  onAddArtifactOpenChange?: (open: boolean) => void;
  onArtifactsChange?: (artifacts: readonly GenericArtifact[]) => void;
  onOpenArtifact: (artifact: GenericArtifact) => void;
  openCreatedArtifactAfterCreate?: boolean;
  onOpenArtifactHref?: (artifact: GenericArtifact) => string | undefined;
  relatedSessionsColumn?: ArtifactListColumnExtension;
  relatedSessionsForArtifact?: (
    artifact: GenericArtifact
  ) => ArtifactSessionTrace;
  selectionNoun?: { plural: string; singular: string };
  statusBoard?: ArtifactBoardConfig;
  showAddArtifactButton?: boolean;
  showBoardAddButton?: boolean;
  showAddFieldButton?: boolean;
  hasDateDimension?: boolean;
  defaultDateRange?: string;
  namesFirstWindow?: boolean;
  /** @deprecated Alias of `hasDateDimension`; prefer the capability. */
  showDateRangeControl?: boolean;
  showSummaryCards?: boolean;
  tableQuickFilters?: boolean;
  ownerChipLabels?: TableFiltersViewModel<string, ArtifactKind>["teamMembers"];
  hideCompletedByDefault?: boolean;
  variant?: "embedded" | "page";
  summaryMetricDefinitions?: readonly Omit<
    ArtifactListSummaryMetric,
    "value"
  >[];
};

export type ArtifactListLayout = "board" | "list";

export type ArtifactGroupOrder = "asc" | "custom" | "desc";

export type ArtifactBoardConfig = {
  editable: boolean;
  sourceLabel?: string;
};

export type ArtifactFilters = {
  mineOnly: boolean;
  favoritesOnly: boolean;
  hideCompleted?: boolean;
  owners: string[];
  statuses: string[];
  kinds: ArtifactKind[];
  tags: string[];
  updatedPreset: TableDatePreset | null;
};

export type CustomFieldFilter = {
  selectedValues?: string[];
  min?: number;
  max?: number;
};

export type ArtifactBulkAction =
  | "favorite"
  | "add-to-project"
  | "assign-owner"
  | "add-tag";

export const initialArtifactFilters: ArtifactFilters = {
  mineOnly: false,
  favoritesOnly: false,
  owners: [],
  statuses: [],
  kinds: [],
  tags: [],
  updatedPreset: null,
};

export const DATE_RANGES = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "60d", label: "Last 60 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "all", label: "All time" },
] as const;

export const EDITABLE_TAGS = [
  "Brief",
  "Design",
  "Design system",
  "Documents",
  "Foundations",
  "Governance",
  "Platform",
  "Principles",
  "Product",
  "Prototype",
  "Research",
  "Sessions",
  "UX",
] as const;

export const REFERENCE_SOURCE_KINDS: Record<string, ArtifactKind | undefined> =
  {
    "Agentic Components": ArtifactKind.Agent,
    Branches: ArtifactKind.Branch,
    Documents: ArtifactKind.Document,
    Issues: ArtifactKind.Issue,
    Projects: undefined,
    Prototypes: ArtifactKind.Prototype,
    Sessions: ArtifactKind.Session,
  };

export type TagDefinition = {
  label: string;
  color: TagColor;
};

export const INITIAL_TAG_DEFINITIONS: TagDefinition[] = EDITABLE_TAGS.map(
  (label, index) => ({
    label,
    color: TAG_COLOR_PALETTE[index % TAG_COLOR_PALETTE.length].name,
  })
);

export type TagEditorContextValue = {
  definitions: TagDefinition[];
  createTag: (label: string) => void;
  setTagColor: (label: string, color: TagColor) => void;
};

export const TagEditorContext = createContext<TagEditorContextValue | null>(
  null
);

export const genericSummaryMetricDefinitions = [
  {
    key: "artifacts-created",
    label: "Artifacts created",
    delta: 12,
    deltaPolarity: MetricPolarityValue.HigherIsBetter,
    info: {
      what: "Artifacts of the selected type created in the current range.",
      how: "Counted from artifacts matching the active filters.",
    },
  },
  {
    key: "token-spend",
    label: "Est. Total",
    delta: 8,
    deltaPolarity: MetricPolarityValue.LowerIsBetter,
    info: {
      what: "Known API costs plus estimated subscription costs for matched artifacts.",
      how: "Adds direct API charges to the API-equivalent estimate of subscription-based token usage from linked creation and revision sessions.",
    },
  },
  {
    key: "creation-cost",
    label: "Median token cost",
    delta: -6,
    deltaPolarity: MetricPolarityValue.LowerIsBetter,
    info: {
      what: "Median estimated token cost to create one matched artifact.",
      how: "Creation-session cost per artifact, using the median to reduce outliers.",
    },
  },
  {
    key: "metric-four",
    label: "Metric #4",
    delta: -14,
    deltaPolarity: MetricPolarityValue.Neutral,
    info: {
      what: "Reserved for a common metric relevant to this artifact type.",
      how: "The artifact type defines the metric, aggregation, and comparison behavior.",
    },
  },
  {
    key: "metric-five",
    label: "Metric #5",
    delta: 6,
    deltaPolarity: MetricPolarityValue.Neutral,
    info: {
      what: "Reserved for the outcome metric that matters for this artifact type.",
      how: "For example merge rate for branches or approval rate for documents.",
    },
  },
] as const;

export const kindIcon = {
  [ArtifactKind.Agent]: ArtifactTypeIcons.Agent,
  [ArtifactKind.Branch]: ArtifactTypeIcons.Branch,
  [ArtifactKind.Document]: ArtifactTypeIcons.Document,
  [ArtifactKind.Deployment]: ArtifactTypeIcons.Deployment,
  [ArtifactKind.Issue]: ArtifactTypeIcons.Issue,
  [ArtifactKind.Prototype]: ArtifactTypeIcons.Prototype,
  [ArtifactKind.Session]: ArtifactTypeIcons.Session,
};

export const genericArtifactColumns: readonly ArtifactListColumn[] = [
  {
    id: "owner",
    kind: ColumnFieldKind.Person,
    label: "Owner",
    filterable: true,
    groupable: true,
    width: columnWidthBounds(130),
    sortable: true,
    tooltip:
      "The single accountable owner. Distinct from collaborators and contributors.",
  },
  {
    id: "collaborators",
    kind: ColumnFieldKind.PersonList,
    label: "Collaborators",
    width: columnWidthBounds(130),
  },
  {
    filterable: true,
    groupable: true,
    id: "status",
    kind: ColumnFieldKind.Choice,
    label: "Status",
    sortable: true,
    width: {},
  },
  {
    align: ColumnAlignment.Start,
    id: "comments",
    kind: ColumnFieldKind.Number,
    label: "Comments",
    width: columnWidthBounds(100),
    sortable: true,
  },
  {
    filterable: true,
    id: "updated",
    kind: ColumnFieldKind.Date,
    label: "Updated",
    sortable: true,
    width: columnWidthBounds(100),
  },
  {
    id: "currentVersion",
    kind: ColumnFieldKind.Text,
    label: "Current version",
    width: columnWidthBounds(110),
    sortable: true,
  },
  {
    filterable: true,
    id: "tags",
    kind: ColumnFieldKind.ChoiceList,
    label: "Tags",
    width: columnWidthBounds(160),
  },
];

export const RELATED_SESSIONS_COLUMN_ID = "relatedSessions";
export const COLLABORATORS_COLUMN_ID = "collaborators";

export function isCustomFieldSortable(field: CustomFieldDefinition): boolean {
  return !["Multi-select", "Reference (multi)"].includes(field.type);
}

export function isCustomFieldGroupable(field: CustomFieldDefinition): boolean {
  return ["Single-select", "Date", "People", "Reference"].includes(field.type);
}

export type ArtifactFilterController = TableFiltersController<
  string,
  ArtifactKind
>;

export function toggleArrayValue<T>(values: T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

export function buildFilterController(
  filters: ArtifactFilters,
  setFilters: Dispatch<SetStateAction<ArtifactFilters>>,
  tableQuickFilters = false,
  teamMembers: TableFiltersViewModel<string, ArtifactKind>["teamMembers"] = []
): ArtifactFilterController {
  const quickLabels = artifactQuickFilterLabels(tableQuickFilters);
  const ownerLabels = new Map(
    teamMembers.map((member) => [member.id, member.label])
  );
  ownerLabels.set(ARTIFACT_GROUP_NO_VALUE, UNASSIGNED_ASSIGNEE_LABEL);
  const activeChips: ArtifactFilterController["activeChips"] = [];
  if (filters.mineOnly) {
    activeChips.push({ category: "assignee", label: quickLabels.assignToMe });
  } else if (filters.owners.length > 0) {
    activeChips.push({
      category: "assignee",
      label: `Owner: ${filters.owners
        .map((ownerId) => ownerLabels.get(ownerId) ?? ownerId)
        .join(", ")}`,
    });
  }
  if (filters.hideCompleted) {
    activeChips.push({
      category: "hideCompleted",
      label: TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems,
    });
  }
  if (filters.favoritesOnly) {
    activeChips.push({
      category: "favorites",
      label: quickLabels.favoritesOnly,
    });
  }
  if (filters.statuses.length > 0) {
    activeChips.push({
      category: "status",
      label: `Status: ${filters.statuses.map(genericArtifactStatusKeyLabel).join(", ")}`,
    });
  }
  if (filters.kinds.length > 0) {
    activeChips.push({
      category: "priority",
      label: `Type: ${filters.kinds.join(", ")}`,
    });
  }
  if (filters.updatedPreset) {
    activeChips.push({
      category: "date",
      label: `Updated: ${datePresetLabel(filters.updatedPreset)}`,
    });
  }
  if (filters.tags.length > 0) {
    activeChips.push({
      category: "tags",
      label: `Tags: ${filters.tags.join(", ")}`,
    });
  }

  return {
    filters: {
      assigneeIds: filters.owners,
      assignToMe: filters.mineOnly,
      hideCompletedItems: filters.hideCompleted === true,
      favoritesOnly: filters.favoritesOnly,
      statuses: filters.statuses,
      priorities: filters.kinds,
      date: filters.updatedPreset
        ? {
            field: TableDateFilterField.UpdatedAt,
            preset: filters.updatedPreset,
          }
        : null,
      tagIds: filters.tags,
    },
    toggleAssignee: (owner) =>
      setFilters((current) => ({
        ...current,
        mineOnly: false,
        owners: toggleArrayValue(current.owners, owner),
      })),
    toggleAssignToMe: () =>
      setFilters((current) => ({
        ...current,
        mineOnly: !current.mineOnly,
        owners: [],
      })),
    toggleHideCompletedItems: () => {
      if (tableQuickFilters) {
        setFilters((current) => ({
          ...current,
          hideCompleted: !current.hideCompleted,
        }));
      }
    },
    toggleFavoritesOnly: () =>
      setFilters((current) => ({
        ...current,
        favoritesOnly: !current.favoritesOnly,
      })),
    toggleStatus: (status) =>
      setFilters((current) => ({
        ...current,
        statuses: toggleArrayValue(current.statuses, status),
      })),
    togglePriority: (kind) =>
      setFilters((current) => ({
        ...current,
        kinds: toggleArrayValue(current.kinds, kind),
      })),
    setDateFilter: (date) =>
      setFilters((current) => ({
        ...current,
        updatedPreset: date?.preset ?? null,
      })),
    toggleTag: (tag) =>
      setFilters((current) => ({
        ...current,
        tags: toggleArrayValue(current.tags, tag),
      })),
    clearCategoryFilter: (category) =>
      setFilters((current) => clearFilterCategory(current, category)),
    clearAllFilters: () =>
      setFilters({ ...initialArtifactFilters, hideCompleted: false }),
    activeChips,
  };
}

export function clearFilterCategory(
  filters: ArtifactFilters,
  category: TableFilterCategory
): ArtifactFilters {
  switch (category) {
    case "assignee":
      return { ...filters, mineOnly: false, owners: [] };
    case "favorites":
      return { ...filters, favoritesOnly: false };
    case "hideCompleted":
      return filters.hideCompleted
        ? { ...filters, hideCompleted: false }
        : filters;
    case "status":
      return { ...filters, statuses: [] };
    case "priority":
      return { ...filters, kinds: [] };
    case "date":
      return { ...filters, updatedPreset: null };
    case "tags":
      return { ...filters, tags: [] };
    default:
      return filters;
  }
}

export function buildFilterViewModel(
  artifacts: readonly GenericArtifact[],
  currentUser = { id: "Ottilie Eastwick", name: "Ottilie Eastwick" },
  tableQuickFilters = false
): TableFiltersViewModel<string, ArtifactKind> {
  const representedKinds = [
    ...new Set(artifacts.map((artifact) => artifact.kind)),
  ];
  const statusOptions = genericArtifactFilterKeys(
    representedKinds,
    artifacts.some((artifact) => genericArtifactStatusRank(artifact) === null)
  ).flatMap((id) => {
    const count = artifacts.filter((artifact) =>
      genericArtifactStatusMatchesKey(artifact, id)
    ).length;
    const option = artifactStatusFilterOption(representedKinds, id, count);
    return option ? [option] : [];
  });
  return {
    currentUser,
    teamMembers: artifactOwnerFilterOptions(artifacts),
    statusOptions,
    priorityOptions: Object.values(ArtifactKind)
      .filter((kind) => representedKinds.includes(kind))
      .map((kind) => ({ id: kind, label: kind })),
    hideCompletedToggle: !tableQuickFilters,
    tagOptions: [
      ...new Map(
        artifacts.flatMap((item) =>
          item.tags.map((tag, index) => {
            const id = item.tagIds?.[index] ?? tag;
            return [id, { id, label: tag }] as const;
          })
        )
      ).values(),
    ],
    labels: {
      filterButton: "Filters",
      ...artifactQuickFilterLabels(tableQuickFilters),
      assignee: "Owner",
      priority: "Type",
      updatedDate: "Updated",
    },
  };
}

export function datePresetLabel(preset: TableDatePreset): string {
  switch (preset) {
    case TableDatePreset.Last24h:
      return "Last 24 hours";
    case TableDatePreset.Last7d:
      return "Last 7 days";
    case TableDatePreset.Last30d:
      return "Last 30 days";
    case TableDatePreset.Last3m:
      return "Last 3 months";
    default:
      return "Custom range";
  }
}

export function updatedPresetMinutes(
  preset: TableDatePreset | null
): number | null {
  switch (preset) {
    case TableDatePreset.Last24h:
      return 24 * 60;
    case TableDatePreset.Last7d:
      return 7 * 24 * 60;
    case TableDatePreset.Last30d:
      return 30 * 24 * 60;
    case TableDatePreset.Last3m:
      return 90 * 24 * 60;
    default:
      return null;
  }
}

export function median(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

export function buildSummaryMetrics(artifacts: readonly GenericArtifact[]) {
  const values = [
    String(artifacts.length),
    formatCost(
      artifacts.reduce((total, artifact) => total + artifact.aiSpend, 0)
    ),
    formatCost(median(artifacts.map((artifact) => artifact.aiSpend))),
    String(
      Math.round(median(artifacts.map((artifact) => artifact.activityCount)))
    ),
    `${Math.round(
      median(artifacts.map((artifact) => artifact.outcomeScore))
    )}%`,
  ];
  return genericSummaryMetricDefinitions.map((metric, index) => ({
    ...metric,
    value: values[index] ?? "0",
  }));
}

export function buildExtensionFilterGroups(
  columns: readonly ArtifactListColumnExtension[],
  artifacts: readonly GenericArtifact[],
  filters: Record<string, CustomFieldFilter>,
  setFilters: Dispatch<SetStateAction<Record<string, CustomFieldFilter>>>
): FilterMenuGroup[] {
  const groups: FilterMenuGroup[] = [];
  for (const column of columns) {
    if (!(column.filterable && (column.filterValues || column.filterRange))) {
      continue;
    }
    const filter = filters[column.id] ?? {};
    if (column.filterRange) {
      groups.push({
        kind: "range",
        id: column.id,
        label: column.label,
        min: filter.min,
        max: filter.max,
        minPlaceholder: "Min",
        maxPlaceholder: "Max",
        onChange: (next) =>
          setFilters((current) => ({ ...current, [column.id]: next })),
      });
      continue;
    }
    const options = [
      ...new Set(
        artifacts.flatMap((artifact) => column.filterValues?.(artifact) ?? [])
      ),
    ].filter(Boolean);
    const emptyOption =
      column.emptyFilterOption &&
      artifacts.some(
        (artifact) => !column.filterValues?.(artifact).some(Boolean)
      )
        ? [column.emptyFilterOption]
        : [];
    groups.push({
      id: column.id,
      label: column.label,
      onToggle: (value: string) =>
        setFilters((current) => ({
          ...current,
          [column.id]: {
            ...current[column.id],
            selectedValues: toggleArrayValue(
              current[column.id]?.selectedValues ?? [],
              value
            ),
          },
        })),
      onSearchChange: column.onFilterSearchChange,
      options: column.filterOptions ?? [
        ...options.map((value) => ({
          id: value,
          label: column.valueLabel?.(value, artifacts) ?? value,
        })),
        ...emptyOption,
      ],
      selectedValues: filter.selectedValues ?? [],
    });
  }
  return groups;
}

export function matchesExtensionFilters(
  artifact: GenericArtifact,
  columns: readonly ArtifactListColumnExtension[],
  filters: Record<string, CustomFieldFilter>
): boolean {
  return columns.every((column) => {
    const filter = filters[column.id] ?? {};
    if (column.filterRange) {
      const value = column.filterRange(artifact);
      return !(
        (filter.min !== undefined && value < filter.min) ||
        (filter.max !== undefined && value > filter.max)
      );
    }
    const selected = filter.selectedValues ?? [];
    if (selected.length === 0 || !column.filterValues) {
      return true;
    }
    if (column.matchesFilter) {
      return column.matchesFilter(artifact, selected);
    }
    const values = column.filterValues(artifact);
    return selected.some((value) => values.includes(value));
  });
}

function artifactQuickFilterLabels(tableQuickFilters: boolean) {
  return tableQuickFilters
    ? {
        assignToMe: TABLE_FILTER_DEFAULT_LABELS.assignToMe,
        favoritesOnly: TABLE_FILTER_DEFAULT_LABELS.favoritesOnly,
      }
    : { assignToMe: "Created by me", favoritesOnly: "Favorites" };
}

export function artifactStatusFilterOption(
  representedKinds: readonly ArtifactKind[],
  id: string,
  count: number
) {
  const facet = genericArtifactFacetForKey(representedKinds, id);
  if (!facet) {
    return null;
  }
  const label = genericArtifactStatusKeyLabel(id);
  return {
    content: (
      <span
        className={facet.normalized.detail ? "ml-3 border-l pl-3" : undefined}
      >
        <UniversalArtifactStatus
          facet={facet}
          variant={ArtifactStatusVariant.FilterOption}
        />
      </span>
    ),
    count,
    id,
    label,
    searchText: label,
  };
}

export function artifactOwnerFilterOptions(
  artifacts: readonly GenericArtifact[]
): TableFiltersViewModel<string, ArtifactKind>["teamMembers"] {
  return [
    ...new Map(
      artifacts.map((item) => [
        item.ownerId ?? item.owner,
        { id: item.ownerId ?? item.owner, label: item.owner },
      ])
    ).values(),
  ];
}
