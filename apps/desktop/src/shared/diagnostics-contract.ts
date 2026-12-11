export type DiagnosticsRepoRow = {
  id: string;
  gitDir: string;
  remoteUrl: string | null;
  repoFullName: string | null;
  defaultBranch: string | null;
  lastSeenAt: string;
  worktreeCount: number;
};

export type BackfillStats = {
  artifactLinks: { totalScanned: number; lastScannedAt: string | null };
  prBackfill?: { totalScanned: number; lastScannedAt: string | null };
};

export type LinkStatsRow = {
  relation: string;
  method: string;
  count: number;
};

export type LinkTotals = {
  totalLinks: number;
  linkedSessions: number;
  linkedArtifacts: number;
};

export type DiagnosticsWithheldRow = {
  rootRawId: string;
  sourcePath: string;
  withheldCount: number;
  reason: string;
  withheldTokens: number | null;
  withheldCacheTokens: number | null;
  earliestChildStartedAt: string | null;
  latestChildEndedAt: string | null;
  windowPartial: boolean;
  observedAt: string;
};

export type DiagnosticsWithheldScan = {
  sourcePath: string;
  observedAt: string;
};

export type ActivityCoverageCell = {
  coveredSpendUsd: number;
  totalSpendUsd: number;
  coverage: number;
  sessionCount: number;
  lowSample: boolean;
  spendLowConfUsd: number;
  spendMediumConfUsd: number;
  spendHighConfUsd: number;
};

export type ActivityCoverageBucket = {
  bucket: string;
  cell: ActivityCoverageCell;
};

export const ACTIVITY_COVERAGE_AXIS_LABELS: Readonly<Record<string, string>> = {
  harness: "Harness",
  autonomy_band: "Autonomy",
  closedloop_user: "ClosedLoop user",
  length_band: "Session length",
};

export type ActivityCoverageAxis = {
  axis: string;
  buckets: ActivityCoverageBucket[];
};

export type ActivityCoverageData = {
  overall: ActivityCoverageCell;
  axes: ActivityCoverageAxis[];
  staleSessionCount: number;
  unrecognizedFormulaSessionCount: number;
};

export type DiagnosticsRequest = {
  includeActivityCoverage?: boolean;
};

export type DiagnosticsData = {
  repos: DiagnosticsRepoRow[];
  backfill: BackfillStats;
  linkStats: LinkStatsRow[];
  linkTotals: LinkTotals;
  opencodeWithheld?: DiagnosticsWithheldRow[];
  opencodeWithheldScans?: DiagnosticsWithheldScan[];
  activityCoverage?: ActivityCoverageData;
};
