export const AutonomyBand = {
  HumanSteered: "human_steered",
  Mixed: "mixed",
  Agentic: "agentic",
} as const;
export type AutonomyBand = (typeof AutonomyBand)[keyof typeof AutonomyBand];

export const AUTONOMY_BAND_CUTPOINTS = {
  humanSteeredMaxExclusive: 34,
  agenticMinInclusive: 67,
} as const;

export const SpendConfidenceTier = {
  Low: "low",
  Medium: "medium",
  High: "high",
} as const;
export type SpendConfidenceTier =
  (typeof SpendConfidenceTier)[keyof typeof SpendConfidenceTier];

const AUTONOMY_BAND_MEMBERSHIP: Record<AutonomyBand, true> = {
  [AutonomyBand.HumanSteered]: true,
  [AutonomyBand.Mixed]: true,
  [AutonomyBand.Agentic]: true,
};

const AUTONOMY_BAND_VALUES: ReadonlySet<string> = new Set(
  Object.keys(AUTONOMY_BAND_MEMBERSHIP)
);

export type SessionActivityMetricsRead = {
  autonomyBand: AutonomyBand | null;
  coverage: number | null;
  spendLowConfUsd: number | null;
  spendMediumConfUsd: number | null;
  spendHighConfUsd: number | null;
  segmentCount: number | null;
  coveredSegmentCount: number | null;
  classifierVersion: number | null;
  metricVersion: number | null;
};

export type SyncedSessionActivityMetrics = {
  autonomyBand?: string | null;
  coverage?: number | null;
  spendLowConfUsd?: number | null;
  spendMediumConfUsd?: number | null;
  spendHighConfUsd?: number | null;
  segmentCount?: number | null;
  coveredSegmentCount?: number | null;
  classifierVersion?: number | null;
  metricVersion?: number | null;
};

export const UNKNOWN_SESSION_ACTIVITY_METRICS: SessionActivityMetricsRead = {
  autonomyBand: null,
  coverage: null,
  spendLowConfUsd: null,
  spendMediumConfUsd: null,
  spendHighConfUsd: null,
  segmentCount: null,
  coveredSegmentCount: null,
  classifierVersion: null,
  metricVersion: null,
};

export function autonomyBandFor(autonomyIndex: number): AutonomyBand {
  if (autonomyIndex < AUTONOMY_BAND_CUTPOINTS.humanSteeredMaxExclusive) {
    return AutonomyBand.HumanSteered;
  }
  if (autonomyIndex < AUTONOMY_BAND_CUTPOINTS.agenticMinInclusive) {
    return AutonomyBand.Mixed;
  }
  return AutonomyBand.Agentic;
}

export function asAutonomyBand(value: string | null): AutonomyBand | null {
  if (value === null) {
    return null;
  }
  return AUTONOMY_BAND_VALUES.has(value) ? (value as AutonomyBand) : null;
}

export type TranscriptArchiveProgress = {
  archivedByteOffset: number | null;
  observedByteSize: number | null;
  fileCount: number;
  reportingFileCount?: number;
  unrecoverableFileCount?: number;
};
