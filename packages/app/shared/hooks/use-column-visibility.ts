"use client";

import {
  mergeColumnOrder,
  orderColumns,
} from "@repo/design-system/lib/column-order";
import { useCallback, useMemo } from "react";
import { booleanRecordOrFallback } from "../lib/local-storage-validators";
import { PRIORITY_COLUMN_LABEL } from "../lib/priority-constants";
import { useOptionalPersistedState } from "./use-optional-persisted-state";

export const DocumentColumn = {
  Type: "type",
  Parent: "parent",
  DueDate: "dueDate",
  Assignee: "assignee",
  Priority: "priority",
  Tags: "tags",
  Updated: "updated",
  Project: "project",
} as const;
export type DocumentColumn =
  (typeof DocumentColumn)[keyof typeof DocumentColumn];

export const ARTIFACT_COLUMN_LABELS: Record<DocumentColumn, string> = {
  [DocumentColumn.Type]: "Type",
  [DocumentColumn.Parent]: "Parent",
  [DocumentColumn.DueDate]: "Due Date",
  [DocumentColumn.Assignee]: "Assignee",
  [DocumentColumn.Priority]: PRIORITY_COLUMN_LABEL,
  [DocumentColumn.Tags]: "Tags",
  [DocumentColumn.Updated]: "Updated",
  [DocumentColumn.Project]: "Project",
};

export const NON_SORTABLE_COLUMNS = new Set<DocumentColumn>([
  DocumentColumn.Tags,
]);

export const ALL_ARTIFACT_COLUMNS: DocumentColumn[] = [
  DocumentColumn.Type,
  DocumentColumn.Assignee,
  DocumentColumn.Parent,
  DocumentColumn.Priority,
  DocumentColumn.Tags,
];

export const PROJECT_DEFAULT_COLUMNS: DocumentColumn[] = [
  DocumentColumn.Priority,
  DocumentColumn.Assignee,
  DocumentColumn.DueDate,
  DocumentColumn.Updated,
];

export const MY_TASKS_DEFAULT_COLUMNS: DocumentColumn[] = [
  DocumentColumn.Type,
  DocumentColumn.Project,
  DocumentColumn.Assignee,
  DocumentColumn.Parent,
  DocumentColumn.Priority,
];

export type ColumnVisibility = Record<DocumentColumn, boolean>;

const DEFAULT_VISIBILITY: ColumnVisibility = {
  [DocumentColumn.Type]: false,
  [DocumentColumn.Parent]: true,
  [DocumentColumn.DueDate]: true,
  [DocumentColumn.Assignee]: true,
  [DocumentColumn.Priority]: true,
  [DocumentColumn.Tags]: true,
  [DocumentColumn.Updated]: true,
  [DocumentColumn.Project]: true,
};

const EMPTY_COLUMN_ORDER: string[] = [];

/**
 * Hook managing which columns are visible in the artifact table, in what
 * order they render, and persistence of both preferences.
 *
 * @param options.storageKey - Local storage key used to persist user visibility preferences,
 *   or `null` to hold them in memory and persist nothing (ISS-9726: the active organization
 *   has not resolved, so there is no key this preference can honestly be written under).
 * @param options.overrides - Per-column forced visibility (e.g., hide Type when filtering to a single type).
 *   These override user toggles and are not saved.
 * @param options.defaults - Per-column default visibility used as the initial value before
 *   the user has stored a preference. Differs from `overrides` in that the user can still
 *   toggle columns; once toggled, the stored preference takes effect.
 * @param options.orderStorageKey - Local storage key used to persist the user's column
 *   ORDER (FEA-4165). Kept separate from `storageKey` so the visibility payload's shape is
 *   unchanged and either preference can be present without the other. OMIT to disable
 *   reordering (order falls back to the canonical `columns` order); pass `null` to keep
 *   reordering available but memory-only, which is the ISS-9726 unresolved-org case. The
 *   two are deliberately different: a table that never offered reordering must not start
 *   offering it while an organization resolves.
 * @param options.columns - The full canonical column set (in default order) this table
 *   toggles + reorders. Defaults to {@link ALL_ARTIFACT_COLUMNS}; pass a table-specific list
 *   (e.g. My Tasks) so ordering + visibility operate over exactly that table's columns.
 */
export function useColumnVisibility(options: {
  storageKey: string | null;
  overrides?: Partial<ColumnVisibility>;
  defaults?: Partial<ColumnVisibility>;
  orderStorageKey?: string | null;
  columns?: readonly DocumentColumn[];
}) {
  const { storageKey, overrides, defaults, orderStorageKey, columns } = options;
  const allColumns = columns ?? ALL_ARTIFACT_COLUMNS;
  const initialVisibility: ColumnVisibility = useMemo(
    () =>
      defaults ? { ...DEFAULT_VISIBILITY, ...defaults } : DEFAULT_VISIBILITY,
    [defaults]
  );
  const [userVisibility, setUserVisibility] =
    useOptionalPersistedState<ColumnVisibility>(
      storageKey,
      initialVisibility,
      booleanRecordOrFallback
    );
  const orderingEnabled = orderStorageKey !== undefined;
  const [rawColumnOrder, setColumnOrder] = useOptionalPersistedState<string[]>(
    resolveColumnOrderKey(storageKey, orderStorageKey),
    EMPTY_COLUMN_ORDER
  );
  const columnOrder = useMemo(
    () => sanitizeColumnOrder(rawColumnOrder),
    [rawColumnOrder]
  );

  const toggleColumn = useCallback(
    (column: DocumentColumn) => {
      setUserVisibility((prev) => ({ ...prev, [column]: !prev[column] }));
    },
    [setUserVisibility]
  );

  const allColumnIds = useMemo(
    () => allColumns.map((column) => String(column)),
    [allColumns]
  );

  const reorderColumns = useCallback(
    (visibleOrder: readonly string[]) => {
      if (!orderingEnabled) {
        return;
      }
      const knownIds = new Set<string>(allColumnIds);
      const storedIds = new Set<string>(columnOrder);
      const currentOrder = [
        ...columnOrder,
        ...allColumnIds.filter((id) => !storedIds.has(id)),
      ];
      const merged = mergeColumnOrder(currentOrder, visibleOrder);
      setColumnOrder(
        merged.filter((id) => knownIds.has(id) || storedIds.has(id))
      );
    },
    [orderingEnabled, allColumnIds, columnOrder, setColumnOrder]
  );

  const resetColumnOrder = useCallback(() => {
    setColumnOrder(EMPTY_COLUMN_ORDER);
  }, [setColumnOrder]);
  const resetColumnVisibility = useCallback(() => {
    setUserVisibility(initialVisibility);
  }, [initialVisibility, setUserVisibility]);

  const visibility: ColumnVisibility = useMemo(
    () => ({ ...initialVisibility, ...userVisibility, ...overrides }),
    [initialVisibility, userVisibility, overrides]
  );

  const visibleColumns = useMemo(() => {
    const ordered = orderingEnabled
      ? orderColumns(
          allColumns.map((column) => ({ id: String(column), column })),
          columnOrder
        ).map((entry) => entry.column)
      : allColumns;
    return ordered.filter((c) => visibility[c]);
  }, [orderingEnabled, allColumns, columnOrder, visibility]);

  return {
    visibility,
    userVisibility,
    visibleColumns,
    toggleColumn,
    columnOrder,
    reorderColumns,
    resetColumnOrder,
    resetColumnVisibility,
  };
}

function sanitizeColumnOrder(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return EMPTY_COLUMN_ORDER;
  }
  if (value.every((id) => typeof id === "string")) {
    return value;
  }
  return EMPTY_COLUMN_ORDER;
}

function resolveColumnOrderKey(
  storageKey: string | null,
  orderStorageKey: string | null | undefined
): string | null {
  if (typeof orderStorageKey === "string") {
    return orderStorageKey;
  }
  if (orderStorageKey === null || storageKey === null) {
    return null;
  }
  return `${storageKey}:order`;
}
