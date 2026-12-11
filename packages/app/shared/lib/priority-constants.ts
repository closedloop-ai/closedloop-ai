import { Priority } from "@repo/api/src/types/common";
import {
  PRIORITY_VALUES_HIGHEST_FIRST,
  PRIORITY_LABELS as SHARED_PRIORITY_LABELS,
  PRIORITY_VALUES_LOWEST_FIRST as SHARED_PRIORITY_VALUES_LOWEST_FIRST,
} from "@repo/design-system/lib/priority-order";

export const PRIORITY_LABELS: Readonly<Record<Priority, string>> =
  SHARED_PRIORITY_LABELS;

export const PRIORITY_VALUES_LOWEST_FIRST: readonly Priority[] =
  SHARED_PRIORITY_VALUES_LOWEST_FIRST;

export const DEFAULT_PRIORITY = Priority.Medium;

export const PRIORITY_OPTIONS_HIGHEST_FIRST: readonly Priority[] =
  PRIORITY_VALUES_HIGHEST_FIRST;

export const PRIORITY_COLUMN_LABEL = "Priority";
