import { ARTIFACT_STATUS_UNKNOWN_LABEL } from "@repo/api/src/types/artifact-status-display";
import { isProjectStatus, ProjectStatus } from "@repo/api/src/types/project";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { comparePriorityValuesForSort } from "@repo/app/shared/lib/priority-sort";
import {
  type SortConfig,
  sortTableData,
} from "@repo/app/shared/lib/table-utils";
import type {
  TableFilterCategory,
  TableFiltersState,
} from "@repo/design-system/components/ui/filter-popover";
import { TableDatePreset } from "@repo/design-system/components/ui/filter-popover";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import {
  PRIORITY_LABEL_NONE,
  PRIORITY_VALUES_HIGHEST_FIRST,
  type PriorityValue,
  priorityLabel,
} from "@repo/design-system/lib/priority-order";
import { PROJECT_STATUS_LABELS } from "./project-constants";
import { type ProjectSummaryRow, projectOwnerKey } from "./project-summary-row";

export const ProjectProgressFilter = {
  Complete: "COMPLETE",
  InProgress: "IN_PROGRESS",
  NoTasks: "NO_TASKS",
  NotStarted: "NOT_STARTED",
} as const;

export type ProjectProgressFilter =
  (typeof ProjectProgressFilter)[keyof typeof ProjectProgressFilter];

export type ProjectSummaryFilters = TableFiltersState<
  ProjectProgressFilter,
  ProjectPriorityFilterValue
>;

export type ProjectLayout = "board" | "list";
export type ProjectGroupOrder = "asc" | "custom" | "desc";

export const UNOWNED_GROUP_KEY = "Unowned";
export const UNKNOWN_STATUS_GROUP_KEY = "status:unknown";
export const NO_PRIORITY_GROUP_KEY = PRIORITY_UNSET_VALUE;

export type ProjectPriorityFilterValue =
  | PriorityValue
  | typeof PRIORITY_UNSET_VALUE;

export type ProjectSummaryGroup = GridTableV2Group<ProjectSummaryRow>;

export const INITIAL_PROJECT_FILTERS: ProjectSummaryFilters = {
  assigneeIds: [],
  assignToMe: false,
  date: null,
  favoritesOnly: false,
  hideCompletedItems: false,
  priorities: [],
  statuses: [],
  tagIds: [],
};

export function projectProgressBucket(
  row: ProjectSummaryRow
): ProjectProgressFilter | null {
  if (row.childTaskCount === 0) {
    return ProjectProgressFilter.NoTasks;
  }
  if (row.completionPercentage === null) {
    return null;
  }
  if (row.completionPercentage === 0) {
    return ProjectProgressFilter.NotStarted;
  }
  if (row.completionPercentage >= 100) {
    return ProjectProgressFilter.Complete;
  }
  return ProjectProgressFilter.InProgress;
}

export function projectProgressLabel(
  progress: ProjectProgressFilter,
  population: string = DEFAULT_PROGRESS_POPULATION
): string {
  if (progress === ProjectProgressFilter.NoTasks) {
    return `No ${population}`;
  }
  if (progress === ProjectProgressFilter.NotStarted) {
    return "Not started";
  }
  if (progress === ProjectProgressFilter.Complete) {
    return "100% Done";
  }
  return "In progress";
}

export function matchesProjectSearch(
  row: ProjectSummaryRow,
  search: string
): boolean {
  const term = search.trim().toLocaleLowerCase();
  return term === "" || row.name.toLocaleLowerCase().includes(term);
}

export function matchesProjectFilters(
  row: ProjectSummaryRow,
  filters: ProjectSummaryFilters,
  nowMs: number
): boolean {
  if (
    filters.assigneeIds.length > 0 &&
    !filters.assigneeIds.includes(row.owner ? projectOwnerKey(row.owner) : "")
  ) {
    return false;
  }
  if (
    filters.priorities.length > 0 &&
    !filters.priorities.includes(row.priority ?? PRIORITY_UNSET_VALUE)
  ) {
    return false;
  }
  if (filters.statuses.length > 0) {
    const bucket = projectProgressBucket(row);
    if (bucket === null || !filters.statuses.includes(bucket)) {
      return false;
    }
  }
  if (filters.date) {
    const cutoff = datePresetCutoff(filters.date.preset, nowMs);
    if (cutoff !== null && (row.updatedAtMs ?? 0) < cutoff) {
      return false;
    }
  }
  return true;
}

export function sortProjects(
  rows: readonly ProjectSummaryRow[],
  sortBy: string,
  sortDir: SortDirection
): ProjectSummaryRow[] {
  if (!isProjectSummarySortColumn(sortBy)) {
    return [...rows];
  }
  return sortTableData(
    [...rows],
    sortBy,
    PROJECT_SUMMARY_SORT_CONFIGS,
    sortDir
  );
}

export function buildProjectGroups(options: {
  rows: readonly ProjectSummaryRow[];
  groupBy: string;
  secondaryGroupBy: string;
  groupOrder: ProjectGroupOrder;
  secondaryGroupOrder: ProjectGroupOrder;
  showEmptyGroups: boolean;
  showEmptySubgroups: boolean;
  statusGroups?: readonly ProjectStatus[];
}): ProjectSummaryGroup[] | undefined {
  const {
    groupBy,
    groupOrder,
    rows,
    secondaryGroupBy,
    secondaryGroupOrder,
    showEmptyGroups,
    showEmptySubgroups,
    statusGroups = ALL_PROJECT_STATUSES,
  } = options;
  if (groupBy === "none") {
    return undefined;
  }
  const primaryGroups = projectGroupDefinitions(
    groupBy,
    rows,
    statusGroups
  ).map((definition) => ({
    ...definition,
    items: rows.filter(
      (row) => projectGroupValue(row, groupBy) === definition.key
    ),
  }));
  const visiblePrimary = primaryGroups.filter(
    (group) => showEmptyGroups || group.items.length > 0
  );
  const subgroupDefinitions =
    secondaryGroupBy === "none"
      ? undefined
      : projectGroupDefinitions(secondaryGroupBy, rows, statusGroups);
  return orderProjectGroups(visiblePrimary, groupOrder).map((group) => ({
    ...group,
    subgroups:
      subgroupDefinitions === undefined
        ? undefined
        : orderProjectGroups(
            subgroupDefinitions
              .map((definition) => ({
                ...definition,
                items: group.items.filter(
                  (row) =>
                    projectGroupValue(row, secondaryGroupBy) === definition.key
                ),
              }))
              .filter(
                (subgroup) => showEmptySubgroups || subgroup.items.length > 0
              ),
            secondaryGroupOrder
          ),
  }));
}

export function projectGroupValue(
  row: ProjectSummaryRow,
  column: string
): string {
  if (column === "priority") {
    return row.priority ?? NO_PRIORITY_GROUP_KEY;
  }
  if (column === "status") {
    return row.status ?? UNKNOWN_STATUS_GROUP_KEY;
  }
  return row.owner ? projectOwnerKey(row.owner) : UNOWNED_GROUP_KEY;
}

export function applyProjectGroupValue(
  row: ProjectSummaryRow,
  column: string,
  value: string | undefined,
  rows: readonly ProjectSummaryRow[]
): ProjectSummaryRow {
  if (!(value && column !== "none")) {
    return row;
  }
  if (column === "priority") {
    if (value === NO_PRIORITY_GROUP_KEY) {
      return { ...row, priority: null };
    }
    const priority = PRIORITY_VALUES_HIGHEST_FIRST.find(
      (candidate) => candidate === value
    );
    return priority ? { ...row, priority } : row;
  }
  if (column === "status") {
    return isProjectStatus(value) ? { ...row, status: value } : row;
  }
  if (column === "owner") {
    if (value === UNOWNED_GROUP_KEY) {
      return { ...row, owner: null };
    }
    const owner = rows.find(
      (candidate) =>
        candidate.owner && projectOwnerKey(candidate.owner) === value
    )?.owner;
    return owner ? { ...row, owner } : row;
  }
  return row;
}

export function clearProjectFilter(
  filters: ProjectSummaryFilters,
  category: TableFilterCategory
): ProjectSummaryFilters {
  if (category === "assignee") {
    return { ...filters, assigneeIds: [] };
  }
  if (category === "status") {
    return { ...filters, statuses: [] };
  }
  if (category === "priority") {
    return { ...filters, priorities: [] };
  }
  if (category === "date") {
    return { ...filters, date: null };
  }
  return filters;
}

export function toggleArrayValue<T>(values: readonly T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((candidate) => candidate !== value)
    : [...values, value];
}

function byNameThenId(a: ProjectSummaryRow, b: ProjectSummaryRow): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

function byId(a: ProjectSummaryRow, b: ProjectSummaryRow): number {
  return a.id.localeCompare(b.id);
}

function compareInstants(
  left: number | null,
  right: number | null,
  direction: SortDirection
): number {
  if (left === null && right === null) {
    return 0;
  }
  if (left === null) {
    return 1;
  }
  if (right === null) {
    return -1;
  }
  const result = left - right;
  return direction === "asc" ? result : -result;
}

const PROJECT_SUMMARY_SORT_CONFIGS = {
  dueDate: {
    key: "dueDateMs",
    directedComparator: (a, b, direction) =>
      compareInstants(a.dueDateMs, b.dueDateMs, direction),
    tieBreak: byNameThenId,
  },
  name: { key: "name", columnType: "string", tieBreak: byId },
  owner: {
    key: "owner",
    directedComparator: (a, b, direction) => {
      const left = a.owner?.name;
      const right = b.owner?.name;
      if (!(left || right)) {
        return 0;
      }
      if (!left) {
        return 1;
      }
      if (!right) {
        return -1;
      }
      const result = left.localeCompare(right);
      return direction === "asc" ? result : -result;
    },
    tieBreak: byNameThenId,
  },
  priority: {
    key: "priority",
    directedComparator: (a, b, direction) =>
      comparePriorityValuesForSort(a.priority, b.priority, direction),
    tieBreak: byNameThenId,
  },
  updated: {
    key: "updatedAtMs",
    directedComparator: (a, b, direction) =>
      compareInstants(a.updatedAtMs, b.updatedAtMs, direction),
    tieBreak: byNameThenId,
  },
} as const satisfies Record<string, SortConfig<ProjectSummaryRow>>;

export const PROJECT_SUMMARY_SORT_COLUMNS = Object.keys(
  PROJECT_SUMMARY_SORT_CONFIGS
) as (keyof typeof PROJECT_SUMMARY_SORT_CONFIGS)[];

export type ProjectSummarySortColumn =
  (typeof PROJECT_SUMMARY_SORT_COLUMNS)[number];

export function isProjectSummarySortColumn(
  column: string
): column is ProjectSummarySortColumn {
  return Object.hasOwn(PROJECT_SUMMARY_SORT_CONFIGS, column);
}

function projectGroupDefinitions(
  column: string,
  rows: readonly ProjectSummaryRow[],
  statusGroups: readonly ProjectStatus[]
): { key: string; label: string }[] {
  if (column === "priority") {
    return [
      ...PRIORITY_VALUES_HIGHEST_FIRST.map((priority) => ({
        key: priority as string,
        label: priorityLabel(priority),
      })),
      { key: NO_PRIORITY_GROUP_KEY, label: PRIORITY_LABEL_NONE },
    ];
  }
  if (column === "status") {
    return projectStatusGroupDefinitions(rows, statusGroups);
  }
  const ownerLabels = new Map<string, string>();
  for (const row of rows) {
    ownerLabels.set(
      row.owner ? projectOwnerKey(row.owner) : UNOWNED_GROUP_KEY,
      row.owner?.name ?? UNOWNED_GROUP_KEY
    );
  }
  return [...ownerLabels.entries()]
    .map(([key, label]) => ({ key, label }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

function projectStatusGroupDefinitions(
  rows: readonly ProjectSummaryRow[],
  statusGroups: readonly ProjectStatus[]
): { key: string; label: string }[] {
  const shown = new Set<ProjectStatus>(statusGroups);
  let hasUnknown = false;
  for (const row of rows) {
    if (row.status === undefined) {
      hasUnknown = true;
    } else {
      shown.add(row.status);
    }
  }
  const definitions: { key: string; label: string }[] =
    ALL_PROJECT_STATUSES.filter((status) => shown.has(status)).map(
      (status) => ({ key: status, label: PROJECT_STATUS_LABELS[status] })
    );
  if (hasUnknown) {
    definitions.push({
      key: UNKNOWN_STATUS_GROUP_KEY,
      label: ARTIFACT_STATUS_UNKNOWN_LABEL,
    });
  }
  return definitions;
}

function orderProjectGroups<T extends { label: string }>(
  groups: T[],
  order: ProjectGroupOrder
): T[] {
  if (order === "custom") {
    return groups;
  }
  const direction = order === "asc" ? 1 : -1;
  return [...groups].sort(
    (left, right) => left.label.localeCompare(right.label) * direction
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

function datePresetCutoff(
  preset: TableDatePreset,
  nowMs: number
): number | null {
  if (preset === TableDatePreset.Last24h) {
    return nowMs - DAY_MS;
  }
  if (preset === TableDatePreset.Last7d) {
    return nowMs - 7 * DAY_MS;
  }
  if (preset === TableDatePreset.Last30d) {
    return nowMs - 30 * DAY_MS;
  }
  if (preset === TableDatePreset.Last3m) {
    return nowMs - 90 * DAY_MS;
  }
  return null;
}

const DEFAULT_PROGRESS_POPULATION = "child tasks";

export function canMoveProjectBetweenGroups(
  row: ProjectSummaryRow,
  groupBy: string,
  secondaryGroupBy: string
): boolean {
  const groupsByStatus = groupBy === "status" || secondaryGroupBy === "status";
  return !(groupsByStatus && row.status === undefined);
}

const ALL_PROJECT_STATUSES: readonly ProjectStatus[] =
  Object.values(ProjectStatus);

export function projectStatusGroupsForScope(
  archived: boolean
): readonly ProjectStatus[] {
  return ALL_PROJECT_STATUSES.filter(
    (status) => (status === ProjectStatus.Archived) === archived
  );
}

export function canDropProjectIntoGroup(
  groupBy: string,
  groupKey: string,
  secondaryGroupBy: string,
  subgroupKey: string | undefined
): boolean {
  const unknownStatus = (column: string, key: string | undefined) =>
    column === "status" && key === UNKNOWN_STATUS_GROUP_KEY;
  return !(
    unknownStatus(groupBy, groupKey) ||
    unknownStatus(secondaryGroupBy, subgroupKey)
  );
}
