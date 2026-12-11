import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type { GridTableV2Group } from "@repo/design-system/components/ui/grid-table-v2";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  DateRange,
  DEFAULT_DATE_RANGE,
  getStableUtcDateWindowForRange,
} from "../../../shared/lib/format-utils";
import {
  hasAnyActiveSessionFacet,
  type SessionFacetFilters,
} from "../../lib/session-filter-adapter";
import {
  buildSessionsCustomFieldFacetGroups,
  filterSessionsByCustomFields,
  hasSessionsCustomFieldSortColumn,
  type SessionsCustomFieldFilter,
  type SessionsCustomFieldFilters,
  type SessionsCustomFieldsController,
  sessionsCustomFieldGroupContribution,
  sortSessionsByCustomField,
  sortSessionsByStableId,
} from "./sessions-list-custom-fields";
import { applyFacetToggle } from "./sessions-list-facets";
import { ownerId } from "./sessions-list-group-values";
import type { SessionsGroupDropController } from "./sessions-list-interactions";
import {
  buildGroups,
  SORT_OPTIONS,
  sortRows,
} from "./sessions-list-surface-rows";
import {
  EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  isSessionsCustomFieldColumnId,
  SESSIONS_LEAD_SORT_FIELD,
  type SessionsListSortRule,
  type SessionsListViewPatch,
} from "./sessions-list-view-state";

export function resolveSessionsRows({
  customFieldFilters,
  customFields,
  dateRange,
  facets,
  isServerDriven,
  now,
  rows,
  scopeUserId,
  search,
  sorts,
}: {
  customFieldFilters: SessionsCustomFieldFilters;
  customFields?: SessionsCustomFieldsController;
  dateRange: DateRange;
  facets: SessionFacetFilters;
  isServerDriven: boolean;
  now?: Date;
  rows: readonly SessionTableRow[];
  scopeUserId: string | null;
  search: string;
  sorts: readonly SessionsListSortRule[];
}) {
  if (isServerDriven) {
    return { filtered: rows, sorted: rows };
  }
  const windowStartMs = resolveSessionsWindowStartMs(dateRange, now);
  const builtInFiltered = rows.filter(
    (row) =>
      (scopeUserId === null || ownerId(row) === scopeUserId) &&
      matchesSessionsSearch(row, search) &&
      isWithinSessionsDateWindow(row, windowStartMs) &&
      (facets.statuses.length === 0 || facets.statuses.includes(row.status)) &&
      (facets.userIds.length === 0 || facets.userIds.includes(ownerId(row)))
  );
  const filtered = customFields
    ? filterSessionsByCustomFields(
        builtInFiltered,
        customFields,
        customFieldFilters
      )
    : builtInFiltered;
  return {
    filtered,
    sorted: sortSessionsByRules(filtered, sorts, customFields),
  };
}

export function resolveSessionsPageSize(
  controlledPageSize: number,
  uncontrolledPageSize: number,
  hasControlledChange: boolean
): number {
  return hasControlledChange ? controlledPageSize : uncontrolledPageSize;
}

function sortSessionsByRules(
  rows: readonly SessionTableRow[],
  sorts: readonly SessionsListSortRule[],
  customFields: SessionsCustomFieldsController | undefined
): SessionTableRow[] {
  const hasCustomFieldSort =
    customFields !== undefined &&
    sorts.some(
      (sort) =>
        isSessionsCustomFieldColumnId(sort.fieldId) &&
        hasSessionsCustomFieldSortColumn(customFields, sort.fieldId)
    );
  let sorted = hasCustomFieldSort ? sortSessionsByStableId(rows) : [...rows];
  for (let index = sorts.length - 1; index >= 0; index -= 1) {
    const sort = sorts[index];
    if (!sort) {
      continue;
    }
    if (customFields && isSessionsCustomFieldColumnId(sort.fieldId)) {
      sorted = sortSessionsByCustomField(
        sorted,
        customFields,
        sort.fieldId,
        sort.direction,
        { preservePriorSortsOnTie: true }
      );
      continue;
    }
    sorted = sortRows(sorted, sort.fieldId, sort.direction);
  }
  return sorted;
}

export function resolveSessionsSortControls(isServerDriven: boolean) {
  if (!isServerDriven) {
    return {
      leadSortKey: SESSIONS_LEAD_SORT_FIELD,
      sortOptions: SORT_OPTIONS,
    } as const;
  }
  return {
    leadSortKey: undefined,
    sortOptions: SORT_OPTIONS.filter(
      (option) => option.id !== SESSIONS_LEAD_SORT_FIELD
    ),
  } as const;
}

export function resolveSessionsFiltersActive({
  customWindowActive,
  dateRange,
  ...nonWindowFilters
}: {
  customWindowActive: boolean;
  dateRange: DateRange;
} & SessionsNonWindowFilters): boolean {
  if (customWindowActive) {
    return true;
  }
  if (dateRange !== DEFAULT_DATE_RANGE) {
    return true;
  }
  return resolveSessionsNonWindowFiltersActive(nonWindowFilters);
}

export function resolveSessionsCustomFieldFacetGroups(
  controller: SessionsCustomFieldsController | undefined,
  filters: SessionsCustomFieldFilters,
  onToggle: (columnId: string, value: string) => void,
  onRangeChange: (
    columnId: string,
    next: { min?: number; max?: number }
  ) => void
) {
  if (!controller) {
    return [];
  }
  return buildSessionsCustomFieldFacetGroups(
    controller,
    filters,
    onToggle,
    onRangeChange
  );
}

export function resolveCustomFieldGroups(
  isGrouped: boolean,
  rows: readonly SessionTableRow[],
  grouping: TableGroupingState,
  customFields: SessionsCustomFieldsController | undefined
) {
  if (!isGrouped) {
    return;
  }
  return buildGroups(rows, grouping, (field, row) => {
    if (!(customFields && isSessionsCustomFieldColumnId(field))) {
      return;
    }
    return sessionsCustomFieldGroupContribution(customFields, field, row.id);
  });
}

export function resolveSessionsCustomFieldFilterHandlers(
  updateView: (patch: SessionsListViewPatch) => void,
  rendered: SessionsCustomFieldFilters
) {
  return {
    onRangeChange: (
      columnId: string,
      nextRange: { min?: number; max?: number }
    ) =>
      updateView((current) => ({
        customFieldFilters: setCustomFieldRange(
          current.customFieldFilters ?? EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
          columnId,
          nextRange
        ),
        page: 0,
      })),
    onToggle: (columnId: string, value: string) =>
      updateView((current) => ({
        customFieldFilters: toggleCustomFieldFilterValue(
          current.customFieldFilters ?? EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
          rendered,
          columnId,
          value
        ),
        page: 0,
      })),
  };
}

export function toggleCustomFieldFilterValue(
  current: SessionsCustomFieldFilters,
  rendered: SessionsCustomFieldFilters,
  columnId: string,
  value: string
): SessionsCustomFieldFilters {
  const next = new Map(current);
  next.set(columnId, {
    kind: "options",
    selectedValues: applyFacetToggle(
      selectedCustomFieldOptions(current.get(columnId)),
      selectedCustomFieldOptions(rendered.get(columnId)),
      value
    ),
  });
  return next;
}

function selectedCustomFieldOptions(
  filter: SessionsCustomFieldFilter | undefined
): readonly string[] {
  return filter?.kind === "options" ? filter.selectedValues : [];
}

export function setCustomFieldRange(
  current: SessionsCustomFieldFilters,
  columnId: string,
  nextRange: { min?: number; max?: number }
): SessionsCustomFieldFilters {
  const next = new Map(current);
  next.set(columnId, { kind: "range", ...nextRange });
  return next;
}

export function toggleSetMember(
  current: ReadonlySet<string>,
  key: string
): Set<string> {
  const next = new Set(current);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  return next;
}

export function resolveAddFieldAction(
  customFields: SessionsCustomFieldsController | undefined,
  setOpen: (open: boolean) => void
): (() => void) | undefined {
  if (!customFields?.onCreateField) {
    return;
  }
  return () => setOpen(true);
}

export const SESSIONS_DATE_WINDOW_TICK_MS = 60 * 60 * 1000;

function resolveSessionsWindowStartMs(
  dateRange: DateRange,
  now: Date | undefined
): number | null {
  const { startDate } = getStableUtcDateWindowForRange(dateRange, now);
  return startDate === undefined ? null : Date.parse(startDate);
}

function isWithinSessionsDateWindow(
  row: SessionTableRow,
  windowStartMs: number | null
): boolean {
  if (windowStartMs === null) {
    return true;
  }
  const startedAtMs = row.startedAtMs;
  if (startedAtMs === undefined || startedAtMs === null) {
    return true;
  }
  return startedAtMs >= windowStartMs;
}

function matchesSessionsSearch(row: SessionTableRow, search: string): boolean {
  if (search === "") {
    return true;
  }
  const needle = search.toLowerCase();
  const haystack = [row.name, row.id, row.harness, row.branch, row.repo]
    .filter((value): value is string => Boolean(value))
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle) || matchesSessionModel(row, needle);
}

function matchesSessionModel(row: SessionTableRow, needle: string): boolean {
  return (row.model ?? "").toLowerCase().includes(needle);
}

export function applyGroupDropWiring(
  groups: GridTableV2Group<SessionTableRow>[] | undefined,
  grouping: TableGroupingState,
  controller: SessionsGroupDropController | undefined
): GridTableV2Group<SessionTableRow>[] | undefined {
  if (!groups) {
    return groups;
  }
  const wired = (fieldId: string | null) =>
    Boolean(fieldId && controller?.canMove(fieldId));
  const primaryWired = wired(grouping.primary.fieldId);
  const secondaryWired = wired(grouping.secondary.fieldId);
  return groups.map((group) => ({
    ...group,
    droppable: group.droppable !== false && primaryWired,
    subgroups: group.subgroups?.map((subgroup) => ({
      ...subgroup,
      droppable: subgroup.droppable !== false && secondaryWired,
    })),
  }));
}

export type SessionsNonWindowFilters = {
  facets: SessionFacetFilters;
  isServerDriven: boolean;
  scopeUserId: string | null;
  search: string;
};

export function resolveSessionsNonWindowFiltersActive({
  facets,
  isServerDriven,
  scopeUserId,
  search,
}: SessionsNonWindowFilters): boolean {
  if (search !== "") {
    return true;
  }
  if (scopeUserId !== null) {
    return true;
  }
  if (isServerDriven) {
    return hasAnyActiveSessionFacet(facets);
  }
  return facets.statuses.length > 0 || facets.userIds.length > 0;
}

export function isSessionsListNarrowedOnlyByWindow({
  customWindowActive,
  dateRange,
  otherFiltersActive,
}: SessionsWindowNarrowing): boolean {
  return (
    !(otherFiltersActive || customWindowActive) &&
    dateRange !== DateRange.AllTime
  );
}

export type SessionsWindowNarrowing = {
  customWindowActive: boolean;
  dateRange: DateRange;
  otherFiltersActive: boolean;
};
