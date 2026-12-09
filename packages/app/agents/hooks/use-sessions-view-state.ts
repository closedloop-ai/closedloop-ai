"use client";

import { GridPreferenceGridKey } from "@repo/api/src/types/grid-preferences";
import { useCallback, useMemo } from "react";
import { z } from "zod";
import { isListCustomFieldWidthColumnId } from "../../custom-fields/lib/list-custom-field-columns";
import {
  type RestoredTableView,
  usePersistedTableViewState,
} from "../../shared/hooks/use-persisted-table-view-state";
import {
  DATE_RANGES,
  type DateRange,
  DEFAULT_DATE_RANGE,
} from "../../shared/lib/format-utils";
import {
  advanceViewStateVersions,
  PERSISTED_COLUMN_WIDTHS_SCHEMA,
  PERSISTED_PAGE_SIZE_SCHEMA,
  PERSISTED_STRING_ARRAY_SCHEMA,
  PERSISTED_VERSION_MARKER_SCHEMA,
  PERSISTED_VIEW_STATE_VERSIONS_SCHEMA,
  persistedEnumValues,
  resolveViewStateVersions,
  ViewStateAxis,
  type ViewStateVersions,
  viewStateVersionOf,
} from "../../shared/lib/view-state-axes";
import type { RememberedRecordExtras } from "../../shared/remembered-view/remembered-view-declaration";
import { useTableRecordStore } from "../../shared/remembered-view/remembered-view-stores";
import {
  type SessionSortDir,
  type SessionSortKey,
  type SessionSortRule,
  SessionSortDir as SortDir,
  SessionSortKey as SortKey,
} from "../lib/session-sort-group";
import { selectOfferableSessionColumns } from "../lib/sessions-column-visibility";
import type { SessionsRememberedFields } from "../lib/sessions-remembered-fields";
import { SESSIONS_REMEMBERED_VIEW } from "../lib/sessions-remembered-view";
import {
  migrateSavedColumnOrder,
  migrateSavedHiddenColumns,
  SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
  SESSIONS_SAVED_VIEW_VERSION,
} from "../lib/sessions-saved-view-migration";
import {
  normalizeSessionColumnId,
  SESSIONS_AUTONOMY_COLUMN_ID,
  SESSIONS_COLUMN_SPECS,
  SESSIONS_DATA_COLUMN_ORDER,
  SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS,
  SESSIONS_ISSUES_COLUMN_ID,
  SESSIONS_LEAD_COLUMN_MIN_WIDTH_PX,
  SESSIONS_LEGIBLE_COLUMN_BUDGET_PX,
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_UPDATED_COLUMN_ID,
  type SessionsColumnId,
} from "../lib/sessions-table-columns";
import { TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_WIDTH_PX } from "../lib/sessions-total-estimated-cost-columns";

const SESSIONS_TOGGLEABLE_COLUMN_SPECS = SESSIONS_COLUMN_SPECS.filter(
  (spec) => spec.id !== SESSIONS_AUTONOMY_COLUMN_ID
).map((spec) => ({
  id: spec.id,
  label: String(spec.label),
}));

export const SESSIONS_TOGGLEABLE_COLUMNS: readonly {
  id: SessionColumnId;
  label: string;
}[] = SESSIONS_TOGGLEABLE_COLUMN_SPECS.map((spec) => ({
  id: spec.id,
  label: spec.label,
}));

export type SessionColumnId = SessionsColumnId;

const SESSIONS_COLUMN_IDS: readonly SessionColumnId[] =
  SESSIONS_TOGGLEABLE_COLUMNS.map((column) => column.id);

const SESSIONS_ORDERABLE_COLUMN_IDS: readonly string[] = [
  ...SESSIONS_COLUMN_IDS,
  SESSIONS_AUTONOMY_COLUMN_ID,
];

const SORT_KEYS = persistedEnumValues(SortKey);
const SORT_DIRS = persistedEnumValues(SortDir);

const secondarySortSchema = z.object({
  direction: z.enum(SORT_DIRS),
  fieldId: z.preprocess(normalizeStoredSortKey, z.enum(SORT_KEYS)),
});

const savedViewSchema = z.object({
  sortKey: z
    .preprocess(normalizeStoredSortKey, z.enum(SORT_KEYS).nullable())
    .default(null),
  sortDir: z.enum(SORT_DIRS),
  secondarySorts: z
    .preprocess(
      (value) => (Array.isArray(value) ? value : []),
      z.array(secondarySortSchema).catch([])
    )
    .default([]),
  dateRange: z.enum(DATE_RANGES).default(DEFAULT_DATE_RANGE),
  hiddenColumns: PERSISTED_STRING_ARRAY_SCHEMA,
  columnOrder: PERSISTED_STRING_ARRAY_SCHEMA,
  columnWidths: PERSISTED_COLUMN_WIDTHS_SCHEMA,
  hiddenSummaryCards: PERSISTED_STRING_ARRAY_SCHEMA,
  viewStateVersions: PERSISTED_VIEW_STATE_VERSIONS_SCHEMA,
  savedViewVersion: PERSISTED_VERSION_MARKER_SCHEMA,
  hiddenColumnsVersion: PERSISTED_VERSION_MARKER_SCHEMA,
  pageSize: PERSISTED_PAGE_SIZE_SCHEMA,
  ...SESSIONS_REMEMBERED_VIEW.schemaShape,
});

type SessionsExtras = RememberedRecordExtras<SessionsRememberedFields> & {
  dateRange: DateRange;
  secondarySorts: readonly SessionSortRule[];
  viewStateVersions: ViewStateVersions;
  hiddenSummaryCards: readonly string[];
};

const DEFAULT_SESSIONS_AXIS_VERSIONS = {
  [ViewStateAxis.ColumnOrder]: SESSIONS_SAVED_VIEW_VERSION,
  [ViewStateAxis.HiddenColumns]: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
} as const;

const DEFAULT_SESSIONS_EXTRAS: SessionsExtras = {
  dateRange: DEFAULT_DATE_RANGE,
  secondarySorts: [],
  viewStateVersions: DEFAULT_SESSIONS_AXIS_VERSIONS,
  hiddenSummaryCards: [],
};
const SESSIONS_OPTIONS_MENU_EXTRAS: Partial<SessionsExtras> = {
  hiddenSummaryCards: DEFAULT_SESSIONS_EXTRAS.hiddenSummaryCards,
};

function parseSavedViewWithMigrations(
  raw: unknown
): RestoredTableView<
  SessionSortKey | null,
  SessionSortDir,
  SessionsExtras
> | null {
  return parseSavedViewInternal(raw);
}

function parseSavedViewInternal(
  raw: unknown
): RestoredTableView<
  SessionSortKey | null,
  SessionSortDir,
  SessionsExtras
> | null {
  const result = savedViewSchema.safeParse(raw);
  if (!result.success) {
    return null;
  }
  const {
    sortKey,
    sortDir,
    hiddenColumns: storedHiddenColumns,
    columnOrder: storedColumnOrder,
    columnWidths,
    dateRange,
    viewStateVersions: envelopeVersions,
    savedViewVersion,
    hiddenColumnsVersion,
    hiddenSummaryCards,
    secondarySorts,
    pageSize,
    ...remembered
  } = result.data;
  const storedVersions = resolveViewStateVersions(
    {
      [ViewStateAxis.ColumnOrder]: savedViewVersion,
      [ViewStateAxis.HiddenColumns]: hiddenColumnsVersion,
    },
    envelopeVersions
  );
  const hiddenColumns = storedHiddenColumns.map(normalizeSessionColumnId);
  const columnOrder = storedColumnOrder.map(normalizeSessionColumnId);
  const migratedHidden = migrateSavedHiddenColumns(
    hiddenColumns,
    viewStateVersionOf(storedVersions, ViewStateAxis.HiddenColumns)
  );
  const migrated = migrateSavedColumnOrder(
    columnOrder,
    SESSIONS_DATA_COLUMN_ORDER,
    viewStateVersionOf(storedVersions, ViewStateAxis.ColumnOrder),
    {
      budgetPx: SESSIONS_LEGIBLE_COLUMN_BUDGET_PX,
      hiddenColumnIds: new Set(migratedHidden.hiddenColumns),
      leadWidthPx: SESSIONS_LEAD_COLUMN_MIN_WIDTH_PX,
      widthsPx: TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_WIDTH_PX,
    }
  );
  const viewStateVersions = advanceViewStateVersions(storedVersions, {
    [ViewStateAxis.ColumnOrder]: migrated.version,
    [ViewStateAxis.HiddenColumns]: migratedHidden.version,
  });
  return {
    sortKey,
    sortDir,
    hiddenColumns: migratedHidden.hiddenColumns,
    columnOrder: migrated.columnOrder,
    columnWidths,
    pageSize,
    extras: {
      ...remembered,
      dateRange,
      viewStateVersions,
      hiddenSummaryCards,
      secondarySorts,
    },
  };
}

export function useSessionsViewState(persistKey?: string) {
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
  } = usePersistedTableViewState<
    SessionSortKey | null,
    SessionSortDir,
    string,
    SessionsExtras
  >({
    persistKey,
    keyPrefix: "sessions:saved-view:",
    gridKey: GridPreferenceGridKey.Sessions,
    columnIds: SESSIONS_ORDERABLE_COLUMN_IDS,
    isWidthOnlyColumnId: isListCustomFieldWidthColumnId,
    defaultHiddenColumns: SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS,
    defaultSortKey: SortKey.LastActivity,
    defaultSortDir: SortDir.Desc,
    sortDirs: [SortDir.Asc, SortDir.Desc],
    defaultExtras: DEFAULT_SESSIONS_EXTRAS,
    resetColumnVersions: resetSessionsColumnVersions,
    parse: parseSavedViewWithMigrations,
  });

  const { store: rememberedStore, setExtras } = useTableRecordStore(
    SESSIONS_REMEMBERED_VIEW,
    {
      extras,
      isViewReady,
      optionsMenuExtras: SESSIONS_OPTIONS_MENU_EXTRAS,
      resetColumns,
      setExtras: setRecordExtras,
    }
  );

  const hiddenSummaryCards = useMemo(
    () => new Set(extras.hiddenSummaryCards),
    [extras.hiddenSummaryCards]
  );

  const setDateRange = useCallback(
    (dateRange: DateRange) => setExtras((prev) => ({ ...prev, dateRange })),
    [setExtras]
  );

  const toggleSummaryCard = useCallback(
    (cardId: string) =>
      setExtras((prev) => {
        const next = new Set(prev.hiddenSummaryCards);
        if (next.has(cardId)) {
          next.delete(cardId);
        } else {
          next.add(cardId);
        }
        return { ...prev, hiddenSummaryCards: [...next] };
      }),
    [setExtras]
  );

  const setSecondarySorts = useCallback(
    (next: readonly SessionSortRule[]) => {
      setExtras((prev) => ({ ...prev, secondarySorts: next }));
    },
    [setExtras]
  );

  return {
    sortKey,
    sortDir,
    dateRange: extras.dateRange,
    isViewReady,
    hiddenSummaryCards,
    toggleSummaryCard,
    visibleColumns,
    columnOrder,
    setColumnOrder,
    columnWidths,
    setColumnWidth,
    pageSize,
    setPageSize,
    secondarySorts: extras.secondarySorts,
    setSecondarySorts,
    setSort,
    toggleSortDir,
    setDateRange,
    toggleColumn,
    resetColumns,
    rememberedStore,
  };
}

export const SESSIONS_GLANCEABLE_COLUMNS: Set<string> = new Set(
  SESSIONS_COLUMN_IDS.filter(
    (id) =>
      id !== "owner" &&
      id !== SESSIONS_PROJECTS_COLUMN_ID &&
      id !== SESSIONS_ISSUES_COLUMN_ID &&
      id !== SESSIONS_UPDATED_COLUMN_ID
  )
);

export function sessionsToggleableColumns({
  hostSuppliedColumnIds,
}: {
  hostSuppliedColumnIds?: readonly string[];
} = {}): readonly { id: SessionColumnId; label: string }[] {
  return selectOfferableSessionColumns(
    SESSIONS_TOGGLEABLE_COLUMN_SPECS,
    hostSuppliedColumnIds ? { hostSuppliedColumnIds } : {}
  ).map((column) => ({ id: column.id, label: column.label }));
}

function normalizeStoredSortKey(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  return normalizeSessionColumnId(value);
}

function resetSessionsColumnVersions(extras: SessionsExtras): SessionsExtras {
  return {
    ...extras,
    viewStateVersions: advanceViewStateVersions(
      extras.viewStateVersions,
      DEFAULT_SESSIONS_AXIS_VERSIONS
    ),
  };
}
