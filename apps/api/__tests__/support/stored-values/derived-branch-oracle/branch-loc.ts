export type OracleFileChangeTotals = {
  headSha: string | null;
  fileCount: number;
  additions: number | null;
  deletions: number | null;
};

export type OracleLocTotals = {
  additions: number | null;
  deletions: number | null;
  filesChanged: number | null;
};

export type OraclePullRequestLoc = {
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
};

const UNKNOWN: OracleLocTotals = {
  additions: null,
  deletions: null,
  filesChanged: null,
};

export function currentFileTotalsOracle(
  totals: OracleFileChangeTotals,
  fileCacheHeadSha: string | null,
  headSha: string | null,
  fileCacheCapped = false
): OracleLocTotals {
  if (!(headSha && fileCacheHeadSha) || fileCacheHeadSha !== headSha) {
    return UNKNOWN;
  }
  if (totals.headSha !== fileCacheHeadSha) {
    return UNKNOWN;
  }
  if (fileCacheCapped) {
    return UNKNOWN;
  }
  if (totals.fileCount === 0) {
    return UNKNOWN;
  }
  return {
    additions: totals.additions,
    deletions: totals.deletions,
    filesChanged: totals.fileCount,
  };
}

export function resolveDetailLocOracle(
  fileTotals: OracleLocTotals,
  pr: OraclePullRequestLoc | null
): OracleLocTotals {
  if (fileTotals.additions !== null && fileTotals.deletions !== null) {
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
