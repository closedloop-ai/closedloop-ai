import {
  isOutputStreamBrokenPipeError,
  type OutputStreamState,
} from "../../shared/broken-pipe.js";
import {
  OBSERVABILITY_SHUTDOWN_DEADLINE_MS,
  raceShutdownDeadline,
} from "../telemetry/shutdown-deadline.js";

export const CRASH_DIALOG_TITLE = "Closedloop encountered a fatal error";

function isSpawnEnoent(err: unknown): boolean {
  return (
    err instanceof Error &&
    "code" in err &&
    "syscall" in err &&
    (err as NodeJS.ErrnoException).code === "ENOENT" &&
    typeof (err as NodeJS.ErrnoException).syscall === "string" &&
    (err as NodeJS.ErrnoException).syscall!.startsWith("spawn")
  );
}

type CrashDialogDeps = {
  showDialog: (title: string, body: string) => void;
  getLogFilePath?: () => string;
};

type ProcessErrorHandlerDeps = Partial<CrashDialogDeps> & {
  log: (msg: string) => void;
  exit: (code: number) => void;
  emitException?: (error: unknown) => void;
  beginShutdown?: () => void;
  flushTelemetry?: () => Promise<void>;
  outputStreams?: readonly (OutputStreamState | null | undefined)[];
};

export async function handleUncaughtException(
  error: Error,
  deps: ProcessErrorHandlerDeps
): Promise<void> {
  if (isSpawnEnoent(error)) {
    deps.log(
      `[error-handler] suppressed spawn ENOENT: ${error.message}${error.stack ? `\n${error.stack}` : ""}`
    );
    return;
  }
  if (
    isOutputStreamBrokenPipeError(
      error,
      deps.outputStreams ?? [process.stdout, process.stderr]
    )
  ) {
    deps.log(
      `[error-handler] suppressed broken-pipe write: ${error.message}${error.stack ? `\n${error.stack}` : ""}`
    );
    return;
  }
  beginShutdownSafely(deps);
  emitExceptionSafely(deps, error);
  deps.log(
    `[error-handler] uncaught exception: ${error.message}${error.stack ? `\n${error.stack}` : ""}`
  );
  showDialogSafely(
    deps,
    CRASH_DIALOG_TITLE,
    formatCrashDialogBody(
      error.message,
      safeGetLogFilePath(deps.getLogFilePath)
    )
  );
  await flushTelemetrySafely(deps);
  deps.exit(1);
}

export async function handleUnhandledRejection(
  reason: unknown,
  deps: ProcessErrorHandlerDeps
): Promise<void> {
  if (!(reason instanceof Error)) {
    emitExceptionSafely(deps, reason);
    deps.log(
      `[error-handler] unhandled rejection (non-Error): ${String(reason)}`
    );
    await flushTelemetrySafely(deps);
    return;
  }

  if (isSpawnEnoent(reason)) {
    deps.log(
      `[error-handler] suppressed spawn ENOENT rejection: ${reason.message}${reason.stack ? `\n${reason.stack}` : ""}`
    );
    return;
  }

  beginShutdownSafely(deps);
  emitExceptionSafely(deps, reason);
  deps.log(
    `[error-handler] unhandled rejection: ${reason.message}${reason.stack ? `\n${reason.stack}` : ""}`
  );
  showDialogSafely(
    deps,
    CRASH_DIALOG_TITLE,
    formatCrashDialogBody(
      reason.message,
      safeGetLogFilePath(deps.getLogFilePath)
    )
  );
  await flushTelemetrySafely(deps);
  deps.exit(1);
}

function beginShutdownSafely(deps: { beginShutdown?: () => void }): void {
  try {
    deps.beginShutdown?.();
  } catch {}
}

function emitExceptionSafely(
  deps: { emitException?: (error: unknown) => void },
  error: unknown
): void {
  try {
    deps.emitException?.(error);
  } catch {}
}

async function flushTelemetrySafely(
  deps: ProcessErrorHandlerDeps
): Promise<void> {
  const flush = deps.flushTelemetry;
  if (!flush) {
    return;
  }
  try {
    await raceShutdownDeadline(flush(), OBSERVABILITY_SHUTDOWN_DEADLINE_MS);
  } catch {}
}

function showDialogSafely(
  deps: ProcessErrorHandlerDeps,
  title: string,
  body: string
): void {
  try {
    deps.showDialog?.(title, body);
  } catch {}
}

function safeGetLogFilePath(fn?: () => string): string | undefined {
  try {
    return fn?.();
  } catch {
    return undefined;
  }
}

export function formatCrashDialogBody(
  errorMessage: string,
  logFilePath?: string
): string {
  let body = `An unexpected error occurred.\n\n${errorMessage}`;
  if (logFilePath) {
    body += `\n\nDetails have been written to:\n${logFilePath}`;
  }
  return body;
}

export function showStartupCrashDialog(
  title: string,
  errorMessage: string,
  deps: CrashDialogDeps
): void {
  const logPath = safeGetLogFilePath(deps.getLogFilePath);
  try {
    deps.showDialog(title, formatCrashDialogBody(errorMessage, logPath));
  } catch {}
}

export type BootstrapErrorHandlerDeps = {
  emitException: (error: unknown) => void;
  showDialog: (message: string) => void;
  exit: (code: number) => void;
};

export function handleBootstrapUncaughtException(
  error: unknown,
  deps: BootstrapErrorHandlerDeps
): void {
  emitExceptionSafely(deps, error);
  deps.showDialog(error instanceof Error ? error.message : String(error));
  deps.exit(1);
}

export function handleBootstrapUnhandledRejection(
  reason: unknown,
  deps: BootstrapErrorHandlerDeps
): void {
  emitExceptionSafely(deps, reason);
  if (!(reason instanceof Error)) {
    return;
  }
  deps.showDialog(reason.message);
  deps.exit(1);
}

const BOOTSTRAP_UNCAUGHT_EXCEPTION_EVENT = "uncaughtException";
const BOOTSTRAP_UNHANDLED_REJECTION_EVENT = "unhandledRejection";

export type BootstrapProcessEventTarget = {
  on: (event: string, listener: (value: unknown) => void) => unknown;
  removeListener: (
    event: string,
    listener: (value: unknown) => void
  ) => unknown;
};

export type BootstrapErrorHandlerRegistration = {
  dispose: () => void;
};

export function registerBootstrapErrorHandlers(
  target: BootstrapProcessEventTarget,
  deps: BootstrapErrorHandlerDeps
): BootstrapErrorHandlerRegistration {
  const onUncaughtException = (error: unknown): void =>
    handleBootstrapUncaughtException(error, deps);
  const onUnhandledRejection = (reason: unknown): void =>
    handleBootstrapUnhandledRejection(reason, deps);

  target.on(BOOTSTRAP_UNCAUGHT_EXCEPTION_EVENT, onUncaughtException);
  target.on(BOOTSTRAP_UNHANDLED_REJECTION_EVENT, onUnhandledRejection);

  return {
    dispose() {
      target.removeListener(
        BOOTSTRAP_UNCAUGHT_EXCEPTION_EVENT,
        onUncaughtException
      );
      target.removeListener(
        BOOTSTRAP_UNHANDLED_REJECTION_EVENT,
        onUnhandledRejection
      );
    },
  };
}
