
export const COLLAPSE_EMPTY = Symbol("collapse-empty");

export type CollapseCellKey = string | typeof COLLAPSE_EMPTY;

export type CollapseKeyExtractor<Item> = (
  columnId: string,
  item: Item
) => CollapseCellKey | null | undefined;

const CONSTANT_RULE_MIN_ROWS = 2;

function normalizeKey(
  key: CollapseCellKey | null | undefined
): CollapseCellKey {
  return key == null ? COLLAPSE_EMPTY : key;
}

function isEmptyForAllRows<Item>(
  columnId: string,
  items: readonly Item[],
  getKey: CollapseKeyExtractor<Item>
): boolean {
  return items.every(
    (item) => normalizeKey(getKey(columnId, item)) === COLLAPSE_EMPTY
  );
}

function isConstantAcrossRows<Item>(
  columnId: string,
  items: readonly Item[],
  getKey: CollapseKeyExtractor<Item>
): boolean {
  const first = normalizeKey(getKey(columnId, items[0]));
  if (first === COLLAPSE_EMPTY) {
    return false;
  }
  return items.every((item) => normalizeKey(getKey(columnId, item)) === first);
}

export type CollapseColumnsOptions = {
  collapseEmptyColumns?: boolean;
};

export function shouldCollapseColumn<Item>(
  columnId: string,
  items: readonly Item[],
  getKey: CollapseKeyExtractor<Item>,
  options?: CollapseColumnsOptions
): boolean {
  if (items.length === 0) {
    return false;
  }
  const collapseEmpty = options?.collapseEmptyColumns ?? true;
  if (collapseEmpty && isEmptyForAllRows(columnId, items, getKey)) {
    return true;
  }
  return (
    items.length >= CONSTANT_RULE_MIN_ROWS &&
    isConstantAcrossRows(columnId, items, getKey)
  );
}

export function collapseConstantColumns<Column extends { id: string }, Item>(
  columns: readonly Column[],
  items: readonly Item[],
  getKey: CollapseKeyExtractor<Item>,
  keepColumnIds?: ReadonlySet<string>,
  options?: CollapseColumnsOptions
): Column[] {
  if (items.length === 0) {
    return [...columns];
  }
  return columns.filter(
    (column) =>
      keepColumnIds?.has(column.id) ||
      !shouldCollapseColumn(column.id, items, getKey, options)
  );
}
