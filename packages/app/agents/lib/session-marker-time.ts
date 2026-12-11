import { formatTime } from "@repo/app/shared/lib/date-utils";

export function formatMarkerTime(value: unknown): string {
  if (value instanceof Date) {
    return formatTime(value, { includeSeconds: true });
  }
  if (typeof value !== "string") {
    return "";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return formatTime(date, { includeSeconds: true });
}
