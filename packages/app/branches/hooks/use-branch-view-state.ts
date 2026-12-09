"use client";

import {
  GridPreferenceGridKey,
  GridPreferenceScopeKey,
} from "@repo/api/src/types/grid-preferences";
import { useCallback, useMemo } from "react";
import { isListCustomFieldWidthColumnId } from "../../custom-fields/lib/list-custom-field-columns";
import {
  type RestoredTableView,
  usePersistedTableViewState,
} from "../../shared/hooks/use-persisted-table-view-state";
import {
  type DateRange,
  DEFAULT_DATE_RANGE,
} from "../../shared/lib/format-utils";
import type { ViewStateVersions } from "../../shared/lib/view-state-axes";
import type { RememberedRecordExtras } from "../../shared/remembered-view/remembered-view-declaration";
import { useTableRecordStore } from "../../shared/remembered-view/remembered-view-stores";
import {
  normalizeBranchColumnIds,
  normalizeBranchColumnWidths,
} from "../lib/branch-column-renames";
import {
  BRANCH_COMMENTS_COLUMN_ID,
  branchColumnLabel,
} from "../lib/branch-column-view-model";
import { parseBranchSavedView } from "../lib/branch-saved-view";
import type { BranchAppliedArrangement } from "../lib/branch-saved-views";
import {
  type BranchSortDir,
  type BranchSortKey,
  DEFAULT_BRANCH_SORT_DIR,
  DEFAULT_BRANCH_SORT_KEY,
  BranchSortDir as SortDir,
} from "../lib/branch-sort-group";
import {
  BRANCHES_REMEMBERED_VIEW,
  type BranchesRememberedFields,
  type BranchRememberedViewSource,
} from "../lib/branches-remembered-view";

export const BRANCH_TOGGLEABLE_COLUMNS = [
  { id: "owner", label: branchColumnLabel("owner") },
  { id: "repo", label: branchColumnLabel("repo") },
  { id: "status", label: branchColumnLabel("status") },
  { id: "lastActivity", label: branchColumnLabel("lastActivity") },
  { id: "sessions", label: branchColumnLabel("sessions") },
  { id: "changes", label: branchColumnLabel("changes") },
  { id: "pr", label: branchColumnLabel("pr") },
  { id: "checks", label: "Checks" },
  {
    id: BRANCH_COMMENTS_COLUMN_ID,
    label: branchColumnLabel(BRANCH_COMMENTS_COLUMN_ID),
  },
] as const;

export const APPROVED_BRANCH_TOGGLEABLE_COLUMNS = [
  { id: "owner", label: branchColumnLabel("owner") },
  { id: "priority", label: branchColumnLabel("priority") },
  { id: "collaborators", label: branchColumnLabel("collaborators") },
  { id: "sessions", label: branchColumnLabel("sessions") },
  { id: "changes", label: branchColumnLabel("changes") },
  { id: "status", label: branchColumnLabel("status") },
  { id: "pr", label: branchColumnLabel("pr") },
  { id: "lastActivity", label: branchColumnLabel("lastActivity") },
  { id: "repo", label: branchColumnLabel("repo") },
  { id: "tags", label: branchColumnLabel("tags") },
  { id: "project", label: branchColumnLabel("project") },
  {
    id: BRANCH_COMMENTS_COLUMN_ID,
    label: branchColumnLabel(BRANCH_COMMENTS_COLUMN_ID),
  },
] as const;

export type BranchColumnId =
  | (typeof BRANCH_TOGGLEABLE_COLUMNS)[number]["id"]
  | (typeof APPROVED_BRANCH_TOGGLEABLE_COLUMNS)[number]["id"];

const BRANCH_COLUMN_IDS: readonly BranchColumnId[] =
  BRANCH_TOGGLEABLE_COLUMNS.map((column) => column.id);
const APPROVED_BRANCH_COLUMN_IDS: readonly BranchColumnId[] =
  APPROVED_BRANCH_TOGGLEABLE_COLUMNS.map((column) => column.id);

type BranchKnownExtras = RememberedRecordExtras<BranchesRememberedFields> & {
  dateRange: DateRange;
  hiddenSummaryCards: string[];
  viewStateVersions: ViewStateVersions;
};

type BranchExtras = BranchKnownExtras & Record<string, unknown>;

const BRANCH_SORT_DIRS: readonly [BranchSortDir, BranchSortDir] = [
  SortDir.Asc,
  SortDir.Desc,
];
const DEFAULT_BRANCH_EXTRAS: BranchExtras = {
  dateRange: DEFAULT_DATE_RANGE,
  hiddenSummaryCards: [],
  viewStateVersions: {},
};
const BRANCH_OPTIONS_MENU_EXTRAS: Partial<BranchExtras> = {
  hiddenSummaryCards: DEFAULT_BRANCH_EXTRAS.hiddenSummaryCards,
};

function parseLegacySavedView(
  raw: unknown
): RestoredTableView<BranchSortKey, BranchSortDir, BranchExtras> | null {
  return parseSavedView(raw);
}

function parseApprovedSavedView(
  raw: unknown
): RestoredTableView<BranchSortKey, BranchSortDir, BranchExtras> | null {
  return parseSavedView(raw);
}

function parseSavedView(
  raw: unknown
): RestoredTableView<BranchSortKey, BranchSortDir, BranchExtras> | null {
  const saved = parseBranchSavedView(raw);
  if (!saved) {
    return null;
  }
  const {
    sortKey,
    sortDir,
    hiddenColumns,
    columnOrder,
    columnWidths,
    dateRange,
    pageSize,
    viewStateVersions,
    hiddenSummaryCards,
    ...carried
  } = saved;
  return {
    sortKey,
    sortDir,
    hiddenColumns: normalizeBranchColumnIds(hiddenColumns),
    columnOrder: normalizeBranchColumnIds(columnOrder),
    columnWidths: normalizeBranchColumnWidths(columnWidths),
    pageSize,
    extras: {
      ...carried,
      dateRange,
      hiddenSummaryCards,
      viewStateVersions,
    },
  };
}

export function useBranchViewState(persistKey?: string, approved = false) {
  const columnIds = approved ? APPROVED_BRANCH_COLUMN_IDS : BRANCH_COLUMN_IDS;
  const {
    sortKey,
    sortDir,
    extras,
    setExtras: setRecordExtras,
    isViewReady,
    visibleColumns,
    columnOrder,
    setColumnOrder,
    columnWidths,
    setColumnWidth,
    pageSize,
    setPageSize,
    setSort,
    toggleSortDir,
    toggleColumn,
    resetColumns,
    applyView,
  } = usePersistedTableViewState<
    BranchSortKey,
    BranchSortDir,
    BranchColumnId,
    BranchExtras
  >({
    persistKey: approved && persistKey ? `${persistKey}:approved` : persistKey,
    keyPrefix: "branches:saved-view:",
    gridKey: GridPreferenceGridKey.Branches,
    scopeKey: approved
      ? GridPreferenceScopeKey.Approved
      : GridPreferenceScopeKey.Default,
    columnIds,
    isWidthOnlyColumnId: isListCustomFieldWidthColumnId,
    defaultSortKey: DEFAULT_BRANCH_SORT_KEY,
    defaultSortDir: DEFAULT_BRANCH_SORT_DIR,
    sortDirs: BRANCH_SORT_DIRS,
    defaultExtras: DEFAULT_BRANCH_EXTRAS,
    parse: approved ? parseApprovedSavedView : parseLegacySavedView,
  });

  const { store: rememberedStore, setExtras } = useTableRecordStore(
    BRANCHES_REMEMBERED_VIEW,
    {
      extras,
      isViewReady,
      optionsMenuExtras: BRANCH_OPTIONS_MENU_EXTRAS,
      pageSize,
      resetColumns,
      setExtras: setRecordExtras,
      setPageSize,
    }
  );

  const setDateRange = useCallback(
    (dateRange: DateRange) => setExtras((prev) => ({ ...prev, dateRange })),
    [setExtras]
  );

  const hiddenSummaryCards = useMemo(
    () => new Set(extras.hiddenSummaryCards),
    [extras.hiddenSummaryCards]
  );

  const toggleSummaryCard = useCallback(
    (cardId: string) =>
      setExtras((prev) => {
        const next = new Set(prev.hiddenSummaryCards);
        if (!next.delete(cardId)) {
          next.add(cardId);
        }
        return { ...prev, hiddenSummaryCards: [...next] };
      }),
    [setExtras]
  );

  const hiddenColumns = columnIds.filter((id) => !visibleColumns.has(id));

  const applyArrangement = useCallback(
    (arrangement: BranchAppliedArrangement) =>
      applyView({
        sortKey: arrangement.sortKey,
        sortDir: arrangement.sortDir,
        hiddenColumns: arrangement.hiddenColumns,
        columnOrder: arrangement.columnOrder,
        columnWidths: arrangement.columnWidths,
        extras: (previous) => ({
          ...previous,
          dateRange: arrangement.dateRange,
        }),
      }),
    [applyView]
  );

  const remembered = useMemo(
    (): BranchRememberedViewSource => ({
      applyArrangement,
      store: rememberedStore,
    }),
    [applyArrangement, rememberedStore]
  );

  return {
    sortKey,
    sortDir,
    dateRange: extras.dateRange,
    hiddenSummaryCards,
    toggleSummaryCard,
    isViewReady,
    visibleColumns,
    hiddenColumns,
    columnOrder,
    setColumnOrder,
    columnWidths,
    setColumnWidth,
    pageSize,
    setSort,
    toggleSortDir,
    setDateRange,
    toggleColumn,
    resetColumns,
    remembered,
  };
}
