import { Observability } from "./observability.js";
import type { DbHostExitDiagnostics } from "./telemetry-protocol.js";

const DB_HOST_EXITED_UNEXPECTEDLY_CATEGORY =
  "desktop.db_host.exited_unexpectedly" as const;

const DB_HOST_RESTART_EXHAUSTED_CATEGORY =
  "desktop.db_host.restart_exhausted" as const;

export function reportDbHostExitedUnexpectedly(
  input: DbHostExitDiagnostics
): void {
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: DB_HOST_EXITED_UNEXPECTEDLY_CATEGORY,
    message: "Desktop db-host exited unexpectedly",
    trace: {},
    diagnostics: { dbHostExit: input },
  });
}

export function reportDbHostRestartExhausted(
  input: DbHostExitDiagnostics
): void {
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: DB_HOST_RESTART_EXHAUSTED_CATEGORY,
    message: "Desktop db-host restart ladder exhausted",
    trace: {},
    diagnostics: { dbHostExit: input },
  });
}
