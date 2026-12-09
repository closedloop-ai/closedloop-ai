import {
  type AgentMonitorRuntimeStatus,
  AgentMonitorRuntimeStatusKind,
} from "../../../shared/agent-monitor-status.js";
import { DbHostExitError } from "../../../shared/db-host-exit-error.js";
import { exponentialBackoffMs } from "../../../shared/exponential-backoff.js";

export const RESTART_BACKOFF_MS = 1000;

export const CRASH_WINDOW_MS = 60_000;
const MAX_RESTART_BACKOFF_MS = 30_000;

export function registerCrashAndComputeBackoff(
  recentCrashes: number[],
  nowMs: number
): number {
  recentCrashes.push(nowMs);
  while (
    recentCrashes.length > 0 &&
    nowMs - recentCrashes[0] > CRASH_WINDOW_MS
  ) {
    recentCrashes.shift();
  }
  return exponentialBackoffMs(
    recentCrashes.length,
    RESTART_BACKOFF_MS,
    MAX_RESTART_BACKOFF_MS
  );
}

export function restartAttemptBackoffMs(attempt: number): number {
  return exponentialBackoffMs(
    attempt,
    RESTART_BACKOFF_MS,
    MAX_RESTART_BACKOFF_MS
  );
}

export const MAX_DB_HOST_RESTART_ATTEMPTS = 8;

export type RestartBudgetVerdict = {
  readonly arm: boolean;
  readonly attempt: number;
};

export function evaluateRestartBudget(
  attemptsSoFar: number
): RestartBudgetVerdict {
  if (!Number.isFinite(attemptsSoFar) || attemptsSoFar < 0) {
    return { arm: false, attempt: MAX_DB_HOST_RESTART_ATTEMPTS };
  }
  if (attemptsSoFar >= MAX_DB_HOST_RESTART_ATTEMPTS) {
    return { arm: false, attempt: attemptsSoFar };
  }
  return { arm: true, attempt: attemptsSoFar + 1 };
}

export function describeRestartExhausted(
  attempts: number,
  lastExitCode: number | null
): string {
  return `db-host restart ladder exhausted after ${attempts} attempt(s) (last exit code: ${lastExitCode ?? "null"}); the local store is unavailable for the rest of this session`;
}

export const DB_HOST_RESTART_EXHAUSTED_USER_REASON =
  "Closedloop's local database stopped responding and could not be restarted. Quit and reopen the app.";

export const DB_HOST_RESTART_EXHAUSTED_RUNTIME_STATUS: AgentMonitorRuntimeStatus =
  {
    kind: AgentMonitorRuntimeStatusKind.Failed,
    dbAhead: false,
    reason: DB_HOST_RESTART_EXHAUSTED_USER_REASON,
  } as const;

export function describeRestartExhaustedOp(op: string): string {
  return `db-host is unavailable after ${MAX_DB_HOST_RESTART_ATTEMPTS} failed restart attempts (op: ${op})`;
}

export function restartExhaustedError(
  lastExitCode: number | null,
  op: string
): DbHostExitError {
  return new DbHostExitError(
    lastExitCode,
    false,
    describeRestartExhaustedOp(op)
  );
}
