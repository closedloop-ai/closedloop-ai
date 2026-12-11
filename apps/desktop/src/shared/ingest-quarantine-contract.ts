export const SourceTimeoutStage = {
  Parse: "parse",
  Import: "import",
} as const;
export type SourceTimeoutStage =
  (typeof SourceTimeoutStage)[keyof typeof SourceTimeoutStage];

export type QuarantinedStageCounts = Record<SourceTimeoutStage, number>;

export type DesktopIngestProgressReport = {
  byHarness: { harness: string; total: number; processed: number }[];
  total: number;
  processed: number;
  preparing: boolean;
  complete: boolean;
  timedOut: boolean;
  /** ISS-14953: see `IngestProgressSnapshot.hasOutstandingSources`. */
  hasOutstandingSources?: true;

  quarantinedCount: number;

  quarantinedByStage: QuarantinedStageCounts;
};
