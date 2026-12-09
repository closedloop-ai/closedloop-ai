export const AnalysisEtaKind = {
  Measured: "measured",
  Calculating: "calculating",
  Unavailable: "unavailable",
  Complete: "complete",
} as const;
export type AnalysisEtaKind =
  (typeof AnalysisEtaKind)[keyof typeof AnalysisEtaKind];

export const AnalysisEtaUnavailableReason = {
  ProgressIndeterminate: "progress-indeterminate",
  Superseded: "superseded",
  Stalled: "stalled",
  Paused: "paused",
  Failed: "failed",
} as const;
export type AnalysisEtaUnavailableReason =
  (typeof AnalysisEtaUnavailableReason)[keyof typeof AnalysisEtaUnavailableReason];

export const ANALYSIS_ETA_UNAVAILABLE_REASONS: readonly AnalysisEtaUnavailableReason[] =
  Object.values(AnalysisEtaUnavailableReason);

export const AnalysisParserActivity = {
  Running: "running",
  Paused: "paused",
  Failed: "failed",
} as const;
export type AnalysisParserActivity =
  (typeof AnalysisParserActivity)[keyof typeof AnalysisParserActivity];

export const AnalysisEtaConfidence = {
  Provisional: "provisional",
  Established: "established",
} as const;
export type AnalysisEtaConfidence =
  (typeof AnalysisEtaConfidence)[keyof typeof AnalysisEtaConfidence];

export const ANALYSIS_ETA_CONTRACT_VERSION = 1;

type AnalysisEtaCommon = {
  contractVersion: typeof ANALYSIS_ETA_CONTRACT_VERSION;
  inventoryRevision: number;
};

export type MeasuredAnalysisEta = AnalysisEtaCommon & {
  kind: typeof AnalysisEtaKind.Measured;
  remainingMs: number;
  rawRemainingMs: number;
  remainingBytes: number;
  throughputBytesPerMs: number;
  confidence: AnalysisEtaConfidence;
  retainedSampleCount: number;
  activeElapsedMs: number;
};

export type CalculatingAnalysisEta = AnalysisEtaCommon & {
  kind: typeof AnalysisEtaKind.Calculating;
  retainedSampleCount: number;
  activeElapsedMs: number;
};

export type UnavailableAnalysisEta = AnalysisEtaCommon & {
  kind: typeof AnalysisEtaKind.Unavailable;
  reason: AnalysisEtaUnavailableReason;
};

export type CompleteAnalysisEta = AnalysisEtaCommon & {
  kind: typeof AnalysisEtaKind.Complete;
};

export type TranscriptAnalysisEta =
  | MeasuredAnalysisEta
  | CalculatingAnalysisEta
  | UnavailableAnalysisEta
  | CompleteAnalysisEta;

export type AnalysisEtaWireKey =
  | keyof MeasuredAnalysisEta
  | keyof CalculatingAnalysisEta
  | keyof UnavailableAnalysisEta
  | keyof CompleteAnalysisEta;

export type AnalysisEtaWire = {
  contractVersion: number;
  inventoryRevision: number;
  kind: AnalysisEtaKind;
  reason?: AnalysisEtaUnavailableReason;
  remainingMs?: number;
  rawRemainingMs?: number;
  remainingBytes?: number;
  throughputBytesPerMs?: number;
  confidence?: AnalysisEtaConfidence;
  retainedSampleCount?: number;
  activeElapsedMs?: number;
};

const ANALYSIS_ETA_WIRE_KEY_WITNESS: Record<AnalysisEtaWireKey, true> = {
  activeElapsedMs: true,
  confidence: true,
  contractVersion: true,
  inventoryRevision: true,
  kind: true,
  rawRemainingMs: true,
  reason: true,
  remainingBytes: true,
  remainingMs: true,
  retainedSampleCount: true,
  throughputBytesPerMs: true,
};

export const ANALYSIS_ETA_WIRE_KEYS = Object.keys(
  ANALYSIS_ETA_WIRE_KEY_WITNESS
) as readonly AnalysisEtaWireKey[];

export function toAnalysisEtaWire(eta: TranscriptAnalysisEta): AnalysisEtaWire {
  const base = {
    contractVersion: eta.contractVersion,
    inventoryRevision: eta.inventoryRevision,
    kind: eta.kind,
  };
  switch (eta.kind) {
    case AnalysisEtaKind.Measured:
      return {
        ...base,
        activeElapsedMs: eta.activeElapsedMs,
        confidence: eta.confidence,
        rawRemainingMs: eta.rawRemainingMs,
        remainingBytes: eta.remainingBytes,
        remainingMs: eta.remainingMs,
        retainedSampleCount: eta.retainedSampleCount,
        throughputBytesPerMs: eta.throughputBytesPerMs,
      };
    case AnalysisEtaKind.Calculating:
      return {
        ...base,
        activeElapsedMs: eta.activeElapsedMs,
        retainedSampleCount: eta.retainedSampleCount,
      };
    case AnalysisEtaKind.Unavailable:
      return { ...base, reason: eta.reason };
    case AnalysisEtaKind.Complete:
      return base;
    default: {
      const unreachable: never = eta;
      return unreachable;
    }
  }
}
