import { isRecoverableDbHostExitError } from "../../../shared/db-host-exit-error.js";
import {
  DB_HOST_SHUTDOWN_ABANDON_REASON,
  isDbHostShutdownError,
} from "../../../shared/db-host-shutdown-error.js";
import { errorMessage } from "../../diagnostics/component-sync-diagnostics.js";
import { HarnessImportOutcome } from "./watcher.js";

export const CollectorImportScope = {
  Historical: "import",
  Live: "live import",
} as const;
export type CollectorImportScope =
  (typeof CollectorImportScope)[keyof typeof CollectorImportScope];

export type CollectorImportFailureReport = {
  readonly line: string;
  readonly reason: string;
  readonly passCompleted: boolean;
};

export function describeCollectorImportFailure(
  collectorKey: string,
  error: unknown,
  scope: CollectorImportScope = CollectorImportScope.Historical
): CollectorImportFailureReport {
  if (isDbHostShutdownError(error)) {
    return {
      line: `collector ${collectorKey} ${scope} abandoned: ${DB_HOST_SHUTDOWN_ABANDON_REASON}`,
      reason: DB_HOST_SHUTDOWN_ABANDON_REASON,
      passCompleted: true,
    };
  }
  const reason = errorMessage(error);
  return {
    line: `collector ${collectorKey} ${scope} failed: ${reason}`,
    reason,
    passCompleted: !isRecoverableDbHostExitError(error),
  };
}

export function importOutcomeForAbandonedPass(
  report: CollectorImportFailureReport,
  redriveBudgeted: boolean
): HarnessImportOutcome {
  if (report.passCompleted) {
    return HarnessImportOutcome.Completed;
  }
  return redriveBudgeted
    ? HarnessImportOutcome.Incomplete
    : HarnessImportOutcome.RetriesExhausted;
}

export function abandonedPassEndsBootImport(
  outcome: HarnessImportOutcome,
  viaWatcher: boolean
): boolean {
  if (outcome === HarnessImportOutcome.Completed) {
    return false;
  }
  return outcome === HarnessImportOutcome.RetriesExhausted || !viaWatcher;
}
