import {
  classifyStaleRow,
  DATA_REVISION_MAINTENANCE_STALE,
  liveCaptureAdmissionAtMs,
  StaleRowAdmission,
} from "./data-revision.js";
import type { DataRevisionRebuildSummary } from "./data-revision-rebuild-summary.js";

export type StaleRevisionSessionRow = {
  id: string;
  harness: string | null;
  status: string;
  lastActivityAt?: string | null;
  /** ISS-14772: optional for the same test-double reason as `lastActivityAt`. */
  dataRevision?: number;
};

type StaleSelectionCounters = Pick<
  DataRevisionRebuildSummary,
  | "skippedActive"
  | "wedgedActiveAdmitted"
  | "owedLiveCapture"
  | "nextLiveCaptureAdmissionAtMs"
>;

/**
 * Group the rows this pass will rebuild, by harness key.
 *
 * A LIVE capture — non-terminal and active within the staleness bound — is left
 * alone and bumps `skippedActive`, because rebuilding mid-capture would race the
 * live write paths. A watcher harness's next reimport stamps the revision. A row
 * parked at {@link DATA_REVISION_MAINTENANCE_STALE} with no new activity is
 * re-stamped only by this rebuild, so it also counts as `owedLiveCapture` and
 * the owed live-capture recheck (ISS-14772) reruns the pass once the row leaves
 * the live window.
 *
 * A WEDGED row — non-terminal but silent past the bound — is admitted and bumps
 * `wedgedActiveAdmitted`. Nothing else will ever reach it: the stale-active sweep
 * holds back exactly these rows and leaves them untouched, so they stay
 * non-terminal for good and no ordinary reimport is coming. Without the bound
 * they are refused on every boot, forever.
 *
 * `now` is the store's clock, awaited once by the caller.
 */
export function groupTerminalStaleByHarness(
  stale: readonly StaleRevisionSessionRow[],
  counters: StaleSelectionCounters,
  now: Date
): Map<string, Set<string>> {
  const pendingByHarness = new Map<string, Set<string>>();
  for (const row of stale) {
    const admission = classifyStaleRow(row, now);
    if (admission === StaleRowAdmission.LiveCapture) {
      counters.skippedActive++;
      recordOwedLiveCapture(row, counters);
      continue;
    }
    if (admission === StaleRowAdmission.WedgedNonTerminal) {
      counters.wedgedActiveAdmitted++;
    }
    const key = row.harness ?? "";
    const existing = pendingByHarness.get(key);
    if (existing) {
      existing.add(row.id);
    } else {
      pendingByHarness.set(key, new Set([row.id]));
    }
  }
  return pendingByHarness;
}

export function wedgedAdmittedIds(
  stale: readonly StaleRevisionSessionRow[],
  now: Date
): Set<string> {
  const ids = new Set<string>();
  for (const row of stale) {
    if (classifyStaleRow(row, now) === StaleRowAdmission.WedgedNonTerminal) {
      ids.add(row.id);
    }
  }
  return ids;
}

export function summarizeOwedLiveCapture(
  stale: readonly StaleRevisionSessionRow[],
  now: Date,
  includeOrdinaryStale = false
): OwedLiveCaptureSummary {
  const summary: OwedLiveCaptureSummary = {
    admittedIds: [],
    owedLiveCapture: 0,
    nextLiveCaptureAdmissionAtMs: null,
  };
  for (const row of stale) {
    if (
      !includeOrdinaryStale &&
      row.dataRevision !== DATA_REVISION_MAINTENANCE_STALE
    ) {
      continue;
    }
    if (classifyStaleRow(row, now) === StaleRowAdmission.LiveCapture) {
      recordOwedLiveCapture(row, summary, includeOrdinaryStale);
    } else {
      summary.admittedIds.push(row.id);
    }
  }
  return summary;
}

function recordOwedLiveCapture(
  row: StaleRevisionSessionRow,
  counters: Pick<
    StaleSelectionCounters,
    "owedLiveCapture" | "nextLiveCaptureAdmissionAtMs"
  >,
  includeOrdinaryStale = false
): void {
  if (
    !includeOrdinaryStale &&
    row.dataRevision !== DATA_REVISION_MAINTENANCE_STALE
  ) {
    return;
  }
  counters.owedLiveCapture++;
  const admissionAtMs = liveCaptureAdmissionAtMs(row);
  if (
    admissionAtMs !== null &&
    (counters.nextLiveCaptureAdmissionAtMs === null ||
      admissionAtMs < counters.nextLiveCaptureAdmissionAtMs)
  ) {
    counters.nextLiveCaptureAdmissionAtMs = admissionAtMs;
  }
}

type OwedLiveCaptureSummary = {
  admittedIds: string[];
  owedLiveCapture: number;
  nextLiveCaptureAdmissionAtMs: number | null;
};
