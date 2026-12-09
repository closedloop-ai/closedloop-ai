import { z } from "zod";
import {
  DATE_RANGES,
  type DateRange,
  DEFAULT_DATE_RANGE,
} from "../../shared/lib/format-utils";
import {
  PERSISTED_COLUMN_WIDTHS_SCHEMA,
  PERSISTED_PAGE_SIZE_SCHEMA,
  PERSISTED_STRING_ARRAY_SCHEMA,
  PERSISTED_VIEW_STATE_VERSIONS_SCHEMA,
  type ViewStateVersions,
} from "../../shared/lib/view-state-axes";
import type { BranchSortDir, BranchSortKey } from "./branch-sort-group";
import {
  BRANCH_STORED_SORT_DIR_SCHEMA,
  BRANCH_STORED_SORT_KEY_SCHEMA,
} from "./branch-sort-schema";
import { BRANCHES_REMEMBERED_VIEW } from "./branches-remembered-view";

export type BranchSavedView = {
  sortKey: BranchSortKey;
  sortDir: BranchSortDir;
  dateRange: DateRange;
  hiddenColumns: string[];
  columnOrder: string[];
  columnWidths: Record<string, number>;
  grouping?: unknown;
  collapsedGroups?: unknown;
  filters?: unknown;
  pageSize?: number;
  viewStateVersions: ViewStateVersions;
  hiddenSummaryCards: string[];
} & Record<string, unknown>;

const branchSavedViewSchema = z
  .object({
    sortKey: BRANCH_STORED_SORT_KEY_SCHEMA,
    sortDir: BRANCH_STORED_SORT_DIR_SCHEMA,
    dateRange: z.enum(DATE_RANGES).default(DEFAULT_DATE_RANGE),
    hiddenColumns: PERSISTED_STRING_ARRAY_SCHEMA,
    columnOrder: PERSISTED_STRING_ARRAY_SCHEMA,
    columnWidths: PERSISTED_COLUMN_WIDTHS_SCHEMA,
    ...BRANCHES_REMEMBERED_VIEW.schemaShape,
    pageSize: PERSISTED_PAGE_SIZE_SCHEMA,
    viewStateVersions: PERSISTED_VIEW_STATE_VERSIONS_SCHEMA,
    hiddenSummaryCards: PERSISTED_STRING_ARRAY_SCHEMA,
  })
  .loose();

export function parseBranchSavedView(input: unknown): BranchSavedView | null {
  const result = branchSavedViewSchema.safeParse(input);
  return result.success ? result.data : null;
}
