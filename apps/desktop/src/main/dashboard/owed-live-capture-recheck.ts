import { MS_PER_HOUR } from "@repo/api/src/types/custom-field-duration";
import { exponentialBackoffMs } from "../../shared/exponential-backoff.js";
import {
  type DataRevisionRebuildDatabase,
  resolveRebuildClock,
} from "../collectors/engine/data-revision-rebuild.js";
import { summarizeOwedLiveCapture } from "../collectors/engine/data-revision-rebuild-stale-selection.js";
import type { DataRevisionRebuildSummary } from "../collectors/engine/data-revision-rebuild-summary.js";
import { effectiveDataRevision } from "../collectors/engine/effective-data-revision.js";
import { errorMessage } from "../diagnostics/component-sync-diagnostics.js";
import {
  defaultTimers,
  type IdleRescheduleTimers,
  POST_BOOT_MAINTENANCE_IDLE_CEILING_MS,
} from "./post-boot-maintenance-idle-reschedule.js";

type OwedLiveCaptureRecheckDeps = {
  db: Pick<DataRevisionRebuildDatabase, "listStaleRevisionSessions" | "now">;
  /** The queued maintenance rerun (`createParsePolicyMaintenanceRerun`). */
  rerun: () => void;
  isClosed: () => boolean;
  log: (message: string) => void;
  /** Milliseconds since the epoch. */
  nowMs?: () => number;
  timers?: IdleRescheduleTimers;
};

export type OwedLiveCaptureRecheck = {
  /** After a rebuild settled: its final view of the parked rows. */
  afterRebuild: (
    summary: Pick<
      DataRevisionRebuildSummary,
      | "owedLiveCapture"
      | "nextLiveCaptureAdmissionAtMs"
      | "errors"
      | "parseErrors"
    >
  ) => void;
  /**
   * After a failed rebuild that will not be re-armed: what it left parked is
   * unknown, so read again after the backed-off wait.
   */
  afterFailedRebuild: () => void;
  cancel: () => void;
};

export function createOwedLiveCaptureRecheck(
  deps: OwedLiveCaptureRecheckDeps
): OwedLiveCaptureRecheck {
  const timers = deps.timers ?? defaultTimers;
  const nowMs = deps.nowMs ?? (() => Date.now());
  // True while a parked row may still be owed a pass; a read still in flight
  // when it clears drops its answer.
  let owed = false;
  let retryOrdinaryStale = false;
  let timer: ReturnType<IdleRescheduleTimers["set"]> | null = null;
  let reading = false;
  // Failures in a row: failed rebuilds, throwing reruns, failed reads, and
  // settles of this recheck's own rerun that left admitted rows unstamped.
  let consecutiveFailures = 0;
  // This recheck asked for a rerun that has not reported back yet.
  let rerunAwaitingSettle = false;
  // That rerun settled; the next read judges whether it stamped the rows it
  // was asked for.
  let judgeSettle = false;
  // The sessions that rerun was asked for.
  let rerunIds: ReadonlySet<string> = new Set();

  const clearTimer = (): void => {
    if (timer) {
      timers.clear(timer);
      timer = null;
    }
  };

  /**
   * `null` (no readable admission instant, or a failure) waits `waitMs` alone.
   */
  const arm = (
    admissionAtMs: number | null,
    waitMs = POST_BOOT_MAINTENANCE_IDLE_CEILING_MS
  ): void => {
    clearTimer();
    const now = nowMs();
    const wakeAtMs =
      admissionAtMs === null
        ? now + waitMs
        : Math.min(admissionAtMs, now + waitMs);
    timer = timers.set(
      () => {
        timer = null;
        check().catch(() => {
          // check() reports its own failures; this only ends the chain.
        });
      },
      // The store clock can lag this one, so a past admission instant must
      // not become a tight read loop.
      Math.max(MIN_REARM_DELAY_MS, wakeAtMs - now)
    );
  };

  /** The backed-off wait for this failure, counting it. */
  const nextFailureWaitMs = (): number => {
    consecutiveFailures += 1;
    return exponentialBackoffMs(
      consecutiveFailures,
      POST_BOOT_MAINTENANCE_IDLE_CEILING_MS,
      OWED_RECHECK_FAILURE_BACKOFF_CAP_MS
    );
  };

  /**
   * After this recheck's own rerun settled: a session that rerun was asked
   * for still parked and admitted means the settle left it unstamped (an
   * unmatched source, a transient parse retry), which counts as a failure and
   * waits instead of rerunning now. A session admitted only since then is new
   * work: the count resets and it reruns at once. Returns whether it armed
   * that wait.
   */
  const settleLeftAdmittedRows = (admittedIds: readonly string[]): boolean => {
    if (!judgeSettle) {
      return false;
    }
    judgeSettle = false;
    const stillParked = admittedIds.filter((id) => rerunIds.has(id)).length;
    if (stillParked === 0) {
      consecutiveFailures = 0;
      return false;
    }
    deps.log(
      `owed live-capture recheck: ${stillParked} admitted session(s) still parked after maintenance settled; reading again later`
    );
    arm(null, nextFailureWaitMs());
    return true;
  };

  const rerunAdmitted = (admittedIds: readonly string[]): void => {
    // The rerun's own settle reports what is still owed.
    owed = false;
    clearTimer();
    rerunIds = new Set(admittedIds);
    deps.log(
      `owed live-capture recheck: ${admittedIds.length} parked session(s) left the live window; rerunning maintenance`
    );
    try {
      rerunAwaitingSettle = true;
      deps.rerun();
    } catch (error) {
      // Nothing ran, so the obligation stands.
      rerunAwaitingSettle = false;
      owed = true;
      deps.log(
        `owed live-capture recheck: rerun failed (${errorMessage(error)}); reading again later`
      );
      arm(null, nextFailureWaitMs());
    }
  };

  const check = async (): Promise<void> => {
    if (reading || !owed || deps.isClosed()) {
      return;
    }
    reading = true;
    try {
      const stale = await deps.db.listStaleRevisionSessions(
        effectiveDataRevision()
      );
      const now = resolveRebuildClock(await deps.db.now?.());
      if (deps.isClosed() || !owed) {
        return;
      }
      const parked = summarizeOwedLiveCapture(stale, now, retryOrdinaryStale);
      if (settleLeftAdmittedRows(parked.admittedIds)) {
        return;
      }
      if (parked.admittedIds.length > 0) {
        rerunAdmitted(parked.admittedIds);
        return;
      }
      if (parked.owedLiveCapture === 0) {
        owed = false;
        retryOrdinaryStale = false;
        clearTimer();
        deps.log("owed live-capture recheck: no parked session is owed");
        return;
      }
      arm(parked.nextLiveCaptureAdmissionAtMs);
    } catch (error) {
      if (deps.isClosed() || !owed) {
        return;
      }
      deps.log(
        `owed live-capture recheck: read failed (${errorMessage(error)}); reading again later`
      );
      arm(null, nextFailureWaitMs());
    } finally {
      reading = false;
    }
  };

  return {
    afterRebuild: (summary) => {
      clearTimer();
      // A settle of this recheck's own rerun stays owed until a read shows it
      // the live window, so a rerun that left its sole admitted row unstamped
      // without throwing reports nothing owed.
      const runtimeFailed = summary.errors > 0;
      judgeSettle =
        rerunAwaitingSettle && !runtimeFailed && summary.parseErrors === 0;
      retryOrdinaryStale = runtimeFailed || (judgeSettle && retryOrdinaryStale);
      owed = summary.owedLiveCapture > 0 || judgeSettle || runtimeFailed;
      rerunAwaitingSettle = false;
      if (runtimeFailed) {
        const waitMs = nextFailureWaitMs();
        if (!deps.isClosed()) {
          arm(null, waitMs);
        }
        return;
      }
      if (!judgeSettle) {
        consecutiveFailures = 0;
      }
      if (owed && !deps.isClosed()) {
        arm(summary.nextLiveCaptureAdmissionAtMs);
      }
    },
    afterFailedRebuild: () => {
      rerunAwaitingSettle = false;
      judgeSettle = false;
      retryOrdinaryStale = true;
      owed = true;
      const waitMs = nextFailureWaitMs();
      if (!deps.isClosed()) {
        arm(null, waitMs);
      }
    },
    cancel: () => {
      owed = false;
      retryOrdinaryStale = false;
      consecutiveFailures = 0;
      rerunAwaitingSettle = false;
      judgeSettle = false;
      rerunIds = new Set();
      clearTimer();
    },
  };
}

/** The shortest wait between reads. */
const MIN_REARM_DELAY_MS = 1000;

/**
 * The longest the failure backoff waits. An internal retry policy, not
 * user-visible (ISS-14772, (orchestrator) direction 2026-11-25).
 */
const OWED_RECHECK_FAILURE_BACKOFF_CAP_MS = 6 * MS_PER_HOUR;
