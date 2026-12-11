import {
  collapsedGroupsEqual,
  PERSISTED_COLLAPSED_GROUPS_SCHEMA,
  type TableCollapsedGroups,
} from "@repo/app/shared/lib/table-collapsed-groups";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  tableGroupingsEqual,
} from "@repo/design-system/components/ui/table-toolbar-model";
import {
  emptySavedViewCollection,
  type SavedViewCollection,
} from "@repo/design-system/lib/table-saved-views";
import { z } from "zod";
import {
  DATE_RANGES,
  type DateRange,
  DEFAULT_DATE_RANGE,
} from "../../shared/lib/format-utils";
import { TABLE_GROUPING_SCHEMA } from "../../shared/lib/table-grouping-serialization";
import {
  PERSISTED_COLUMN_WIDTHS_SCHEMA,
  PERSISTED_PAGE_SIZE_SCHEMA,
  PERSISTED_STRING_ARRAY_SCHEMA,
} from "../../shared/lib/view-state-axes";
import {
  normalizeBranchColumnIds,
  normalizeBranchColumnWidths,
} from "./branch-column-renames";
import type { BranchFilters } from "./branch-row";
import { DEFAULT_BRANCH_FILTERS } from "./branch-row";
import {
  type BranchSortDir,
  type BranchSortKey,
  DEFAULT_BRANCH_SORT_DIR,
  DEFAULT_BRANCH_SORT_KEY,
} from "./branch-sort-group";
import {
  BRANCH_STORED_SORT_DIR_SCHEMA,
  BRANCH_STORED_SORT_KEY_SCHEMA,
} from "./branch-sort-schema";
import { BRANCH_FILTER_LIST_KEYS } from "./branches-remembered-filters";

export type BranchViewArrangement = {
  sortKey: BranchSortKey;
  sortDir: BranchSortDir;
  dateRange: DateRange;
  hiddenColumns: string[];
  columnOrder: string[];
  columnWidths: Record<string, number>;
  filters: BranchFilters;
  grouping: TableGroupingState;
  collapsedGroups: TableCollapsedGroups;
  pageSize?: number;
};

export type BranchAppliedArrangement = Omit<BranchViewArrangement, "filters">;

const stringArraySchema = PERSISTED_STRING_ARRAY_SCHEMA;

const columnIdListSchema = stringArraySchema.transform(
  normalizeBranchColumnIds
);

const columnWidthMapSchema = PERSISTED_COLUMN_WIDTHS_SCHEMA.transform(
  normalizeBranchColumnWidths
);

const numberOrUndefined = z
  .preprocess(
    (value) =>
      typeof value === "number" && Number.isFinite(value) ? value : undefined,
    z.number().optional()
  )
  .optional();

const branchFiltersSchema: z.ZodType<BranchFilters> = z
  .object({
    names: stringArraySchema,
    statuses: stringArraySchema,
    owners: stringArraySchema,
    repos: stringArraySchema,
    pullRequests: stringArraySchema,
    lastActiveRanges: stringArraySchema,
    tags: stringArraySchema,
    priorities: stringArraySchema,
    sessionPresence: stringArraySchema,
    locMin: numberOrUndefined,
    locMax: numberOrUndefined,
  })
  .catch({ ...DEFAULT_BRANCH_FILTERS });

const branchViewArrangementSchema = z
  .object({
    sortKey: BRANCH_STORED_SORT_KEY_SCHEMA,
    sortDir: BRANCH_STORED_SORT_DIR_SCHEMA,
    dateRange: z.enum(DATE_RANGES).default(DEFAULT_DATE_RANGE),
    hiddenColumns: columnIdListSchema,
    columnOrder: columnIdListSchema,
    columnWidths: columnWidthMapSchema,
    filters: branchFiltersSchema,
    grouping:
      TABLE_GROUPING_SCHEMA.catch(EMPTY_TABLE_GROUPING).default(
        EMPTY_TABLE_GROUPING
      ),
    collapsedGroups: PERSISTED_COLLAPSED_GROUPS_SCHEMA,
    pageSize: PERSISTED_PAGE_SIZE_SCHEMA,
  })
  .loose();

const savedViewSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    arrangement: branchViewArrangementSchema,
  })
  .loose();

const collectionSchema = z
  .object({
    views: z
      .preprocess(
        (value) => (Array.isArray(value) ? value : []),
        z.array(z.unknown())
      )
      .transform((raw) =>
        raw.flatMap((item) => {
          const result = savedViewSchema.safeParse(item);
          return result.success ? [result.data] : [];
        })
      )
      .default([]),
    activeViewId: z.string().nullable().default(null),
  })
  .loose();

export function parseBranchSavedViews(
  input: unknown
): SavedViewCollection<BranchViewArrangement> {
  const result = collectionSchema.safeParse(input);
  if (!result.success) {
    return emptySavedViewCollection<BranchViewArrangement>();
  }
  const { views, activeViewId } = result.data;
  const activeExists =
    activeViewId !== null && views.some((view) => view.id === activeViewId);
  return {
    ...result.data,
    views,
    activeViewId: activeExists ? activeViewId : null,
  };
}

export const DEFAULT_BRANCH_ARRANGEMENT: BranchViewArrangement = {
  sortKey: DEFAULT_BRANCH_SORT_KEY,
  sortDir: DEFAULT_BRANCH_SORT_DIR,
  dateRange: DEFAULT_DATE_RANGE,
  hiddenColumns: [],
  columnOrder: [],
  columnWidths: {},
  filters: { ...DEFAULT_BRANCH_FILTERS },
  grouping: EMPTY_TABLE_GROUPING,
  collapsedGroups: {},
  pageSize: DEFAULT_TABLE_PAGE_SIZE,
};

function stringListsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((value, index) => value === sortedB[index]);
}

export function branchFiltersEqual(
  a: BranchFilters,
  b: BranchFilters
): boolean {
  return (
    BRANCH_FILTER_LIST_KEYS.every((key) => stringListsEqual(a[key], b[key])) &&
    a.locMin === b.locMin &&
    a.locMax === b.locMax
  );
}

function columnWidthsEqual(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>
): boolean {
  const ids = Object.keys(a);
  if (ids.length !== Object.keys(b).length) {
    return false;
  }
  return ids.every((id) => a[id] === b[id]);
}

export function branchArrangementsEqual(
  a: BranchViewArrangement,
  b: BranchViewArrangement
): boolean {
  return (
    a.sortKey === b.sortKey &&
    a.sortDir === b.sortDir &&
    a.dateRange === b.dateRange &&
    stringListsEqual(a.hiddenColumns, b.hiddenColumns) &&
    a.columnOrder.length === b.columnOrder.length &&
    a.columnOrder.every((value, index) => value === b.columnOrder[index]) &&
    columnWidthsEqual(a.columnWidths, b.columnWidths) &&
    branchFiltersEqual(a.filters, b.filters) &&
    tableGroupingsEqual(a.grouping, b.grouping) &&
    collapsedGroupsEqual(a.collapsedGroups, b.collapsedGroups) &&
    branchArrangementPageSize(a) === branchArrangementPageSize(b)
  );
}

export function branchArrangementPageSize(arrangement: {
  pageSize?: number;
}): number {
  return arrangement.pageSize ?? DEFAULT_TABLE_PAGE_SIZE;
}

export function mergeBranchArrangement(
  stored: BranchViewArrangement,
  live: BranchViewArrangement
): BranchViewArrangement {
  return { ...stored, ...live };
}
