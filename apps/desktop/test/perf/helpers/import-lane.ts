export const BOOT_TO_SESSIONS_STEP = "boot-to-sessions";

export const IMPORT_COMPLETION_STEP = "import-completion";

export const PerfFailureReason = {
  SurfaceNeverRendered: "surface-never-rendered",
  ImportNeverSettled: "import-never-settled",
  LifecycleNeverTerminal: "lifecycle-never-terminal",
} as const;
export type PerfFailureReason =
  (typeof PerfFailureReason)[keyof typeof PerfFailureReason];

export const SurfaceWaitBlocker = {
  Unrecognized: "unrecognized",
} as const;
export type SurfaceWaitBlocker =
  (typeof SurfaceWaitBlocker)[keyof typeof SurfaceWaitBlocker];

export type SurfaceObservation = {
  headings?: readonly string[];
};

const BLOCKER_DIAGNOSIS: Record<SurfaceWaitBlocker, string> = {
  [SurfaceWaitBlocker.Unrecognized]:
    "no screen this lane recognizes was on top; the renderer may have crashed, or mounted a takeover the lane does not know about",
};

export function surfaceWaitFailureMessage(
  observed: SurfaceObservation,
  waitedMs: number
): string {
  const blocker = SurfaceWaitBlocker.Unrecognized;
  const headings = observed.headings ?? [];
  const seen =
    headings.length > 0 ? ` Headings on screen: ${headings.join(" | ")}.` : "";
  return (
    `${PerfFailureReason.SurfaceNeverRendered}: the Sessions surface did not render within ${waitedMs}ms, ` +
    `so \`${BOOT_TO_SESSIONS_STEP}\` was never recorded and the import was never measured. ` +
    `Blocker: ${blocker} — ${BLOCKER_DIAGNOSIS[blocker]}.${seen} ` +
    "This is the harness failing to reach the app, not the import it exists to measure."
  );
}

export type ImportTimeoutReading = {
  observedMs: number;
  countStillChanging: boolean;
  bootImportEnded: boolean;
};

export function importNeverSettledMessage(
  reading: ImportTimeoutReading
): string {
  const stalledLifecycle = !(
    reading.countStillChanging || reading.bootImportEnded
  );
  if (stalledLifecycle) {
    return (
      `${PerfFailureReason.LifecycleNeverTerminal}: the session count held steady, but the app never reported its boot import complete or timed out within ${reading.observedMs}ms. ` +
      `Recorded as the timeout form of \`${IMPORT_COMPLETION_STEP}\` because the settle could not be confirmed — the importer is NOT established as the thing that stalled.`
    );
  }
  return (
    `${PerfFailureReason.ImportNeverSettled}: the session count was still changing after ${reading.observedMs}ms. ` +
    `Recorded as the timeout form of \`${IMPORT_COMPLETION_STEP}\`. ` +
    "The surface rendered and the store was read every poll; the import itself did not settle."
  );
}

export type SettlementReading = {
  stableWindowStartedAtMs: number;
  firstCountChangeAtMs: number | null;
  observedAtMs: number;
};

export function resolveSettleAtMs(reading: SettlementReading): number {
  if (reading.firstCountChangeAtMs === null) {
    return reading.observedAtMs;
  }
  return reading.stableWindowStartedAtMs;
}
