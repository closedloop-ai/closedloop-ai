import type { BranchRow } from "@repo/api/src/types/branch";

export function selectRequestedBranches(
  items: BranchRow[],
  ids: readonly string[] | undefined
): BranchRow[] {
  if (!ids || ids.length === 0) {
    return items;
  }
  const wanted = new Set<string>();
  for (const id of ids) {
    if (typeof id === "string" && id.length > 0) {
      wanted.add(id);
    }
  }
  if (wanted.size === 0) {
    return items;
  }
  return items.filter((item) => wanted.has(item.id));
}

export function pageBranches(
  items: BranchRow[],
  limit: number | undefined,
  offset: number | undefined
): BranchRow[] {
  const start = Math.max(0, Math.trunc(offset ?? 0));
  if (limit == null) {
    return items.slice(start);
  }
  return items.slice(start, start + Math.max(0, Math.trunc(limit)));
}
