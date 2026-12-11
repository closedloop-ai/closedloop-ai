import type { TableDateRangeOption } from "@repo/design-system/components/ui/table-toolbar-toggles-v2";
import {
  DATE_RANGE_LABELS,
  DATE_RANGE_SHORT_LABELS,
  DATE_RANGES,
} from "./format-utils";

export const TABLE_DATE_RANGE_OPTIONS: readonly TableDateRangeOption[] =
  DATE_RANGES.map((value) => ({
    value,
    label: DATE_RANGE_LABELS[value],
    shortLabel: DATE_RANGE_SHORT_LABELS[value],
  }));
