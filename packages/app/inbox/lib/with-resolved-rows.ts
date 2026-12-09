import type { InboxRowViewModel } from "./inbox-row-view-model";

export type ResolvedRow = { row: InboxRowViewModel; index: number };

export function withResolvedRows(
  listed: readonly InboxRowViewModel[],
  resolved: ReadonlyMap<string, ResolvedRow>
): InboxRowViewModel[] {
  const merged = [...listed];
  const listedIds = new Set(listed.map((row) => row.id));
  const missing = [...resolved.values()]
    .filter(({ row }) => !listedIds.has(row.id))
    .sort((a, b) => a.index - b.index);
  for (const { row, index } of missing) {
    merged.splice(Math.max(0, Math.min(index, merged.length)), 0, row);
  }
  return merged;
}
