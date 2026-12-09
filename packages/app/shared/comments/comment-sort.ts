import type { SortDirection } from "@repo/app/shared/lib/table-utils";

export function parseTimestampMs(
  value: string | Date | null | undefined
): number {
  if (value == null) {
    return 0;
  }
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function sortByCreatedAtThenId<
  T extends { id: string; createdAt: string },
>(items: readonly T[], dir: SortDirection = "asc"): T[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    const delta = parseTimestampMs(a.createdAt) - parseTimestampMs(b.createdAt);
    return sign * (delta === 0 ? a.id.localeCompare(b.id) : delta);
  });
}
