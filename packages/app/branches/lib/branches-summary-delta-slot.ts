import type { DateRange } from "../../shared/lib/format-utils";

export function branchesSummaryReservesDeltaSlot(
  dateRange: DateRange
): boolean {
  return dateRange !== "all";
}
