import { parseDateLocal } from "./date-utils";

export type SortDirection = "asc" | "desc";

export type SortConfig<T> = {
  key: keyof T | string;
  comparator?: (a: T, b: T) => number;
  directedComparator?: (a: T, b: T, direction: SortDirection) => number;
  columnType?: "string" | "number" | "date";
  tieBreak?: (a: T, b: T) => number;
};

function breakTie<T>(a: T, b: T, config: SortConfig<T>): number {
  return config.tieBreak ? config.tieBreak(a, b) : 0;
}

function compareSortValues<T>(
  a: T,
  b: T,
  config: SortConfig<T>,
  direction: SortDirection
): number {
  const primary = comparePrimary(a, b, config, direction);
  return primary === 0 ? breakTie(a, b, config) : primary;
}

function comparePrimary<T>(
  a: T,
  b: T,
  config: SortConfig<T>,
  direction: SortDirection
): number {
  if (config.directedComparator) {
    return config.directedComparator(a, b, direction);
  }

  if (config.comparator) {
    const result = config.comparator(a, b);
    return direction === "asc" ? result : -result;
  }

  return compareByKey(a, b, config, direction);
}

export function sortItems<T>(
  items: T[],
  config: SortConfig<T>,
  direction: SortDirection
): T[] {
  return [...items].sort((a, b) => compareSortValues(a, b, config, direction));
}

export function sortTableData<T>(
  items: T[],
  sortBy: string | null,
  configs: Record<string, SortConfig<T>>,
  sortDir: SortDirection
): T[] {
  if (!sortBy) {
    return items;
  }
  const config = configs[sortBy] as SortConfig<T> | undefined;
  if (!config) {
    return items;
  }
  return sortItems(items, config, sortDir);
}

function compareByKey<T>(
  a: T,
  b: T,
  config: SortConfig<T>,
  direction: SortDirection
): number {
  const aValue = (a as Record<string, unknown>)[config.key as string];
  const bValue = (b as Record<string, unknown>)[config.key as string];

  const aNull = aValue == null;
  const bNull = bValue == null;
  if (aNull && bNull) {
    return 0;
  }
  if (aNull) {
    return 1;
  }
  if (bNull) {
    return -1;
  }

  if (config.columnType === "date") {
    return compareDates(aValue, bValue, direction);
  }

  if (config.columnType === "number") {
    const aNum = aValue as number;
    const bNum = bValue as number;
    const result = aNum - bNum;
    return direction === "asc" ? result : -result;
  }

  const aStr = String(aValue ?? "");
  const bStr = String(bValue ?? "");
  const result = aStr.localeCompare(bStr);
  return direction === "asc" ? result : -result;
}

function compareDates(
  aValue: unknown,
  bValue: unknown,
  direction: SortDirection
): number {
  const aTime = sortableTime(aValue);
  const bTime = sortableTime(bValue);
  const aUnknown = Number.isNaN(aTime);
  const bUnknown = Number.isNaN(bTime);
  if (aUnknown && bUnknown) {
    return 0;
  }
  if (aUnknown) {
    return 1;
  }
  if (bUnknown) {
    return -1;
  }

  const result = aTime - bTime;
  return direction === "asc" ? result : -result;
}

function sortableTime(value: unknown): number {
  const date =
    typeof value === "string" ? parseDateLocal(value) : (value as Date);
  return date.getTime();
}
