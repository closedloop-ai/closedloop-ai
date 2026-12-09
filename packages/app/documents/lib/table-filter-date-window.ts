import type { ArtifactDateWindow } from "@repo/api/src/types/artifact-date-filter";
import {
  DatePreset,
  dateRangeForPreset,
  type TableFilters,
} from "@repo/app/documents/hooks/use-table-filters";

export function tableFilterDateWindow(
  filters: TableFilters,
  now: Date
): ArtifactDateWindow | null {
  const date = filters.date;
  if (date === null) {
    return null;
  }
  if (date.preset === DatePreset.Custom) {
    if (!(date.startDate && date.endDate) || date.endDate < date.startDate) {
      return null;
    }
    return { field: date.field, from: date.startDate, to: date.endDate };
  }
  const range = dateRangeForPreset(date.preset, now);
  return range === null
    ? null
    : { field: date.field, from: range.start, to: range.end };
}
