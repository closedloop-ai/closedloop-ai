import { BranchStatus } from "@repo/api/src/types/branch";
import { isLocEnriched } from "@repo/lib/branches/loc-per-dollar";
import type { BranchFileChangeTotals } from "./branch-read-service/file-change-totals-read";

export type LocTotals = {
  additions: number | null;
  deletions: number | null;
  filesChanged: number | null;
};

export type PullRequestLocDetail = {
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
};

export function currentFileTotals(
  totals: BranchFileChangeTotals,
  fileCacheHeadSha: string | null,
  headSha: string | null,
  fileCacheCapped = false
): LocTotals {
  if (!(headSha && fileCacheHeadSha) || fileCacheHeadSha !== headSha) {
    return { additions: null, deletions: null, filesChanged: null };
  }
  if (totals.headSha !== fileCacheHeadSha) {
    return { additions: null, deletions: null, filesChanged: null };
  }
  if (fileCacheCapped) {
    return { additions: null, deletions: null, filesChanged: null };
  }
  if (totals.fileCount === 0) {
    return { additions: null, deletions: null, filesChanged: null };
  }
  return {
    additions: totals.additions,
    deletions: totals.deletions,
    filesChanged: totals.fileCount,
  };
}

export function analyticsPullRequestSize(
  status: BranchStatus,
  fileTotals: { additions: number | null; deletions: number | null }
): number | null {
  if (status !== BranchStatus.Merged) {
    return null;
  }
  if (!isLocEnriched(fileTotals)) {
    return null;
  }
  return fileTotals.additions + fileTotals.deletions;
}

export function resolveDetailLoc(
  fileTotals: LocTotals,
  pr: PullRequestLocDetail | null
): LocTotals {
  if (isLocEnriched(fileTotals)) {
    return fileTotals;
  }
  if (pr && pr.additions != null && pr.deletions != null) {
    return {
      additions: pr.additions,
      deletions: pr.deletions,
      filesChanged: pr.changedFiles ?? fileTotals.filesChanged,
    };
  }
  return fileTotals;
}
