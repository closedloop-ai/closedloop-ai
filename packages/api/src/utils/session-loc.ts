const BRANCH_KEY_SEP = "\u0000";

export type SessionLocEntry = {
  loc: number;
  locSource: string | null | undefined;
  repositoryFullName?: string | null;
  branch?: string | null;
};

export function sumSessionLocDedupedByBranch(
  entries: Iterable<SessionLocEntry>
): number {
  let total = 0;
  const fallbackByBranch = new Map<string, number>();
  for (const entry of entries) {
    const loc = Number.isFinite(entry.loc) && entry.loc > 0 ? entry.loc : 0;
    if (loc === 0) {
      continue;
    }
    const branchKey = fallbackBranchKey(entry);
    if (branchKey === null) {
      total += loc;
      continue;
    }
    const prior = fallbackByBranch.get(branchKey);
    if (prior === undefined || loc > prior) {
      fallbackByBranch.set(branchKey, loc);
    }
  }
  for (const branchTotal of fallbackByBranch.values()) {
    total += branchTotal;
  }
  return total;
}

function fallbackBranchKey(entry: SessionLocEntry): string | null {
  if (!isBranchFallbackLocSource(entry.locSource)) {
    return null;
  }
  const repo = entry.repositoryFullName;
  const branch = entry.branch;
  if (!(repo && branch)) {
    return null;
  }
  return `${repo}${BRANCH_KEY_SEP}${branch}`;
}

export const LOC_SOURCE_GIT = "git";
export const LOC_SOURCE_BRANCH_FALLBACK = "branch_fallback";

export function isBranchFallbackLocSource(
  locSource: string | null | undefined
): boolean {
  return locSource === LOC_SOURCE_BRANCH_FALLBACK;
}
