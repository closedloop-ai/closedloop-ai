import type { desktopTelemetryDiagnosticsSchema } from "./schema";

export const DiagnosticsSkewPosture = {
  NoBoundedVocabulary: "no_bounded_vocabulary",
  FoldsUnknown: "folds_unknown",
  CanRefuseUnknown: "can_refuse_unknown",
} as const;

export type DiagnosticsSkewPosture =
  (typeof DiagnosticsSkewPosture)[keyof typeof DiagnosticsSkewPosture];

type DesktopDiagnosticsField =
  keyof typeof desktopTelemetryDiagnosticsSchema.shape;

export const DESKTOP_DIAGNOSTICS_SKEW_POSTURE: Record<
  DesktopDiagnosticsField,
  DiagnosticsSkewPosture
> = {
  logTail: DiagnosticsSkewPosture.NoBoundedVocabulary,
  exitCode: DiagnosticsSkewPosture.NoBoundedVocabulary,
  planSource: DiagnosticsSkewPosture.CanRefuseUnknown,
  tokenUsage: DiagnosticsSkewPosture.NoBoundedVocabulary,
  stderrTail: DiagnosticsSkewPosture.NoBoundedVocabulary,
  exitSignal: DiagnosticsSkewPosture.NoBoundedVocabulary,
  elapsedMs: DiagnosticsSkewPosture.NoBoundedVocabulary,
  stdoutBytes: DiagnosticsSkewPosture.NoBoundedVocabulary,
  abortReason: DiagnosticsSkewPosture.NoBoundedVocabulary,
  diagnosticsVersion: DiagnosticsSkewPosture.NoBoundedVocabulary,
  decisionTableVerification: DiagnosticsSkewPosture.CanRefuseUnknown,
  desktopUpdate: DiagnosticsSkewPosture.FoldsUnknown,
  desktopShutdown: DiagnosticsSkewPosture.CanRefuseUnknown,
  pluginUpdate: DiagnosticsSkewPosture.CanRefuseUnknown,
  outboundNetwork: DiagnosticsSkewPosture.FoldsUnknown,
  supportUpload: DiagnosticsSkewPosture.CanRefuseUnknown,
  loopPerf: DiagnosticsSkewPosture.NoBoundedVocabulary,
  lifecycle: DiagnosticsSkewPosture.NoBoundedVocabulary,
  tokenCostPricingMiss: DiagnosticsSkewPosture.CanRefuseUnknown,
  storeIntegrity: DiagnosticsSkewPosture.CanRefuseUnknown,
  storePerf: DiagnosticsSkewPosture.CanRefuseUnknown,
  migrationStep: DiagnosticsSkewPosture.CanRefuseUnknown,
  spawnMeta: DiagnosticsSkewPosture.NoBoundedVocabulary,
  dbHostExit: DiagnosticsSkewPosture.NoBoundedVocabulary,
  collectorRecordsDropped: DiagnosticsSkewPosture.FoldsUnknown,
  invocationSyncMissingParents: DiagnosticsSkewPosture.FoldsUnknown,
  syncLaneStall: DiagnosticsSkewPosture.FoldsUnknown,
  dbHostTelemetryRefused: DiagnosticsSkewPosture.CanRefuseUnknown,
  dbHostReplyRejected: DiagnosticsSkewPosture.CanRefuseUnknown,
  harnessResultEnvelopesDropped: DiagnosticsSkewPosture.CanRefuseUnknown,
  rendererHealth: DiagnosticsSkewPosture.CanRefuseUnknown,
  localReadFailed: DiagnosticsSkewPosture.FoldsUnknown,
  syncLaneGaveUp: DiagnosticsSkewPosture.FoldsUnknown,
  syncLaneReArmed: DiagnosticsSkewPosture.FoldsUnknown,
};
