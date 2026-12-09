import { DATE_RANGES, type DateRange } from "../../shared/lib/format-utils";

export const SESSION_DATE_RANGE_PARAM = "range";

export function parseSessionDateRangeParam(
  value: string | null | undefined
): DateRange | null {
  if (value == null) {
    return null;
  }
  const match = DATE_RANGES.find((range) => range === value);
  return match ?? null;
}
