const RESTART_ALREADY_IN_FLIGHT = "a restart is already in flight";

export const CRASH_STORM_THRESHOLD = 3;

export type UnexpectedDbHostExit = {
  code: number | null;
  crashesInWindow: number;
  backoffMs: number;
  crashWindowMs: number;
  restartAlreadyInFlight: boolean;
};

export function isDbHostCrashStorm(crashesInWindow: number): boolean {
  return crashesInWindow >= CRASH_STORM_THRESHOLD;
}

export function describeUnexpectedDbHostExit(
  exit: UnexpectedDbHostExit
): string {
  const codeText = exit.code ?? "null";
  const scheduled = isDbHostCrashStorm(exit.crashesInWindow)
    ? `backing off ${exit.backoffMs}ms before restart`
    : `restarting in ${exit.backoffMs}ms`;
  const recovery = exit.restartAlreadyInFlight
    ? RESTART_ALREADY_IN_FLIGHT
    : scheduled;
  if (isDbHostCrashStorm(exit.crashesInWindow)) {
    return `db-host crash storm: ${exit.crashesInWindow} crashes in ${
      exit.crashWindowMs / 1000
    }s (code: ${codeText}); ${recovery}`;
  }
  return `db-host exited unexpectedly (code: ${codeText}); ${recovery}`;
}
