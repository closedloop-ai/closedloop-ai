import {
  filterValidColumnOrder,
  filterValidColumnWidths,
  mergePreservedColumnIds,
  NO_PRESERVED_COLUMN_IDS,
  type PreservedColumnIds,
  partitionPreservedColumnIds,
} from "../lib/preserved-column-ids";
import type { RestoredTableView } from "./use-persisted-table-view-state";

export type StoredViewSnapshot<
  TSort,
  TSortDir,
  TColumnId extends string,
  TExtra,
> = {
  sortKey: TSort;
  sortDir: TSortDir;
  extras: TExtra;
  hiddenColumns: Set<TColumnId>;
  columnOrder: string[];
  columnWidths: Record<string, number>;
  preservedColumnIds: PreservedColumnIds;
  pageSize: number;
};

export function normalizeStoredTableView<
  TSort,
  TSortDir,
  TColumnId extends string,
  TExtra,
>(
  saved: RestoredTableView<TSort, TSortDir, TExtra>,
  validColumnIds: ReadonlySet<string>,
  defaultPageSize: number,
  isWidthOnlyColumnId?: (id: string) => boolean
): StoredViewSnapshot<TSort, TSortDir, TColumnId, TExtra> {
  return {
    sortKey: saved.sortKey,
    sortDir: saved.sortDir,
    extras: saved.extras,
    hiddenColumns: new Set<TColumnId>(
      saved.hiddenColumns.filter((id): id is TColumnId =>
        validColumnIds.has(id)
      )
    ),
    columnOrder: filterValidColumnOrder(saved.columnOrder, validColumnIds),
    columnWidths: filterValidColumnWidths(
      saved.columnWidths,
      validColumnIds,
      isWidthOnlyColumnId
    ),
    preservedColumnIds: partitionPreservedColumnIds(
      saved,
      validColumnIds,
      isWidthOnlyColumnId
    ),
    pageSize: saved.pageSize ?? defaultPageSize,
  };
}

export function serializeTableView<
  TSort,
  TSortDir,
  TExtra extends Record<string, unknown>,
>(view: SerializableTableView<TSort, TSortDir, TExtra>): string | null {
  const stored = mergePreservedColumnIds(
    {
      columnOrder: view.columnOrder,
      columnWidths: view.columnWidths,
      hiddenColumns: view.hiddenColumns,
    },
    view.preservedColumnIds
  );
  const reserved: Record<ReservedStoredViewKey, unknown> = {
    sortKey: view.sortKey,
    sortDir: view.sortDir,
    hiddenColumns: stored.hiddenColumns,
    columnOrder: stored.columnOrder,
    columnWidths: stored.columnWidths,
    pageSize: view.pageSize,
  };
  const serialized = JSON.stringify({
    ...view.opaqueFields,
    ...view.extras,
    ...reserved,
  });
  if (serialized.length > MAX_SERIALIZED_TABLE_VIEW_LENGTH) {
    return null;
  }
  return serialized;
}

export function serializeTableViewWithinCeiling<
  TSort,
  TSortDir,
  TExtra extends Record<string, unknown>,
>(
  view: SerializableTableView<TSort, TSortDir, TExtra>,
  declaredColumnIds: ReadonlySet<string>
): string | null {
  const withoutCarry = { ...view, preservedColumnIds: NO_PRESERVED_COLUMN_IDS };
  return (
    serializeTableView(view) ??
    serializeTableView(withoutCarry) ??
    serializeTableView({
      ...withoutCarry,
      columnWidths: filterValidColumnWidths(
        view.columnWidths,
        declaredColumnIds
      ),
    })
  );
}

export const MAX_SERIALIZED_TABLE_VIEW_LENGTH = 64 * 1024;

type SerializableTableView<
  TSort,
  TSortDir,
  TExtra extends Record<string, unknown>,
> = {
  extras: TExtra;
  sortKey: TSort;
  sortDir: TSortDir;
  hiddenColumns: Iterable<string>;
  columnOrder: readonly string[];
  columnWidths: Record<string, number>;
  preservedColumnIds: PreservedColumnIds;
  pageSize: number;
  opaqueFields: Record<string, unknown>;
};

const RESERVED_STORED_VIEW_KEYS = [
  "columnOrder",
  "columnWidths",
  "hiddenColumns",
  "pageSize",
  "sortDir",
  "sortKey",
] as const;

type ReservedStoredViewKey = (typeof RESERVED_STORED_VIEW_KEYS)[number];

const RESERVED_STORED_VIEW_KEY_SET: ReadonlySet<string> = new Set(
  RESERVED_STORED_VIEW_KEYS
);

export const NO_OPAQUE_STORED_VIEW_FIELDS: Record<string, unknown> =
  Object.freeze(Object.create(null));

export function opaqueStoredViewFields(
  raw: unknown,
  extras: Record<string, unknown>
): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return NO_OPAQUE_STORED_VIEW_FIELDS;
  }
  const carried: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(raw)) {
    if (
      !(RESERVED_STORED_VIEW_KEY_SET.has(key) || Object.hasOwn(extras, key))
    ) {
      carried[key] = value;
    }
  }
  return carried;
}
