import { TABLE_PAGE_SIZE_MAX } from "@repo/api/src/types/table-page-size-limits";

export const DEFAULT_LIST_LIMIT = 25;
export const MAX_LIST_LIMIT = TABLE_PAGE_SIZE_MAX;

export const MAX_LIST_IDS = 100;

export function clampLimit(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_LIST_LIMIT;
  }
  return Math.min(Math.max(Math.floor(value), 1), MAX_LIST_LIMIT);
}

export function clampOffset(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(Math.floor(value), 0);
}
