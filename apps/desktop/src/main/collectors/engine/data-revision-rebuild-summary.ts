export type DataRevisionRebuildSummary = {
  staleTotal: number;
  rebuilt: number;
  deleted: number;
  skippedActive: number;
  wedgedActiveAdmitted: number;
  /**
   * ISS-14772: the `skippedActive` rows parked at the maintenance sentinel
   * (`DATA_REVISION_MAINTENANCE_STALE`). New activity reimports and re-stamps
   * such a row; without it only the rebuild does, so each one is still owed a
   * pass. Post-boot maintenance hands this to the owed live-capture recheck.
   */
  owedLiveCapture: number;
  /**
   * ISS-14772: epoch ms at which the earliest of those rows leaves the live
   * window `classifyStaleRow` applies, or `null` when none has a readable
   * activity anchor.
   */
  nextLiveCaptureAdmissionAtMs: number | null;
  raceSkipped: number;
  missingSource: number;
  unmatchedSource: number;
  parseErrors: number;
  errors: number;
  storageReset: boolean;
  missingSourceRollupsRecomputed: number;
  changedSessionIds: string[];
};

export function createEmptyDataRevisionRebuildSummary(): DataRevisionRebuildSummary {
  return {
    staleTotal: 0,
    rebuilt: 0,
    deleted: 0,
    skippedActive: 0,
    wedgedActiveAdmitted: 0,
    owedLiveCapture: 0,
    nextLiveCaptureAdmissionAtMs: null,
    raceSkipped: 0,
    missingSource: 0,
    unmatchedSource: 0,
    parseErrors: 0,
    errors: 0,
    storageReset: false,
    missingSourceRollupsRecomputed: 0,
    changedSessionIds: [],
  };
}

export function logRebuildSummary(
  summary: DataRevisionRebuildSummary,
  log: (message: string) => void,
  currentRevision: number
): void {
  log(
    `data-revision rebuild complete (revision ${currentRevision}): stale=${summary.staleTotal} rebuilt=${summary.rebuilt} deleted=${summary.deleted} skippedActive=${summary.skippedActive} wedgedActiveAdmitted=${summary.wedgedActiveAdmitted} owedLiveCapture=${summary.owedLiveCapture} raceSkipped=${summary.raceSkipped} missingSource=${summary.missingSource} missingSourceRollupsRecomputed=${summary.missingSourceRollupsRecomputed} unmatchedSource=${summary.unmatchedSource} parseErrors=${summary.parseErrors} errors=${summary.errors} storageReset=${summary.storageReset}`
  );
}
