import { MAX_CUSTOM_FIELDS_PER_ORG } from "@repo/api/src/types/custom-field";
import { isUsableColumnWidth } from "./column-width";

export type PreservedColumnIds = {
  hiddenColumns: readonly string[];
  columnOrder: readonly string[];
  columnWidths: Readonly<Record<string, number>>;
};

export const NO_PRESERVED_COLUMN_IDS: PreservedColumnIds = Object.freeze({
  columnOrder: Object.freeze<string[]>([]),
  columnWidths: Object.freeze({}),
  hiddenColumns: Object.freeze<string[]>([]),
});

type StoredColumnArrangement = {
  hiddenColumns?: readonly string[];
  columnOrder?: readonly string[];
  columnWidths?: Readonly<Record<string, number>>;
};

export function filterValidColumnWidths(
  widths: Readonly<Record<string, number>> | undefined,
  validColumnIds: ReadonlySet<string>,
  isWidthOnlyColumnId: (id: string) => boolean = noWidthOnlyColumnIds
): Record<string, number> {
  const usable = Object.entries(widths ?? {}).filter(([, width]) =>
    isUsableColumnWidth(width)
  );
  const keptWidthOnly = new Set(
    usable
      .filter(([id]) => !validColumnIds.has(id) && isWidthOnlyColumnId(id))
      .slice(-MAX_CUSTOM_FIELDS_PER_ORG)
      .map(([id]) => id)
  );
  return Object.fromEntries(
    usable.filter(([id]) => validColumnIds.has(id) || keptWidthOnly.has(id))
  );
}

export function filterValidColumnOrder(
  order: readonly string[] | undefined,
  validColumnIds: ReadonlySet<string>
): string[] {
  const seen = new Set<string>();
  const next: string[] = [];
  for (const id of order ?? []) {
    if (validColumnIds.has(id) && !seen.has(id)) {
      seen.add(id);
      next.push(id);
    }
  }
  return next;
}

export function partitionPreservedColumnIds(
  stored: StoredColumnArrangement,
  validColumnIds: ReadonlySet<string>,
  isWidthOnlyColumnId: (id: string) => boolean = noWidthOnlyColumnIds
): PreservedColumnIds {
  const hiddenColumns = capCarriedIds(
    (stored.hiddenColumns ?? []).filter((id) => !validColumnIds.has(id))
  );
  const columnOrder = capCarriedIds(
    (stored.columnOrder ?? []).filter((id) => !validColumnIds.has(id))
  );
  const carriedWidths: [string, number][] = [];
  for (const [id, width] of Object.entries(stored.columnWidths ?? {})) {
    if (
      !(validColumnIds.has(id) || isWidthOnlyColumnId(id)) &&
      isUsableColumnWidth(width)
    ) {
      carriedWidths.push([id, width]);
    }
  }
  const columnWidths = Object.fromEntries(capCarriedWidths(carriedWidths));
  if (
    hiddenColumns.length === 0 &&
    columnOrder.length === 0 &&
    Object.keys(columnWidths).length === 0
  ) {
    return NO_PRESERVED_COLUMN_IDS;
  }
  return { columnOrder, columnWidths, hiddenColumns };
}

export function mergePreservedColumnIds(
  applied: {
    hiddenColumns: Iterable<string>;
    columnOrder: readonly string[];
    columnWidths: Readonly<Record<string, number>>;
  },
  preserved: PreservedColumnIds
): {
  hiddenColumns: string[];
  columnOrder: string[];
  columnWidths: Record<string, number>;
} {
  return {
    columnOrder: [...applied.columnOrder, ...preserved.columnOrder],
    columnWidths: { ...preserved.columnWidths, ...applied.columnWidths },
    hiddenColumns: [...applied.hiddenColumns, ...preserved.hiddenColumns],
  };
}

export const MAX_PRESERVED_COLUMN_IDS_PER_AXIS = 64;

function capCarriedIds(carried: readonly string[]): string[] {
  return carried.slice(0, MAX_PRESERVED_COLUMN_IDS_PER_AXIS);
}

function capCarriedWidths(
  carried: readonly [string, number][]
): readonly [string, number][] {
  return carried.slice(-MAX_PRESERVED_COLUMN_IDS_PER_AXIS);
}

function noWidthOnlyColumnIds(): boolean {
  return false;
}

export function resizeColumnWidth(
  widths: Readonly<Record<string, number>>,
  resized: { id: string; widthPx: number },
  validColumnIds: ReadonlySet<string>,
  isWidthOnlyColumnId?: (id: string) => boolean
): Record<string, number> {
  const { [resized.id]: _replaced, ...rest } = widths;
  return filterValidColumnWidths(
    { ...rest, [resized.id]: resized.widthPx },
    validColumnIds,
    isWidthOnlyColumnId
  );
}
