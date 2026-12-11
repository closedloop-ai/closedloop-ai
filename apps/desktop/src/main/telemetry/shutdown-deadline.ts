export const OBSERVABILITY_SHUTDOWN_DEADLINE_MS = 2000;

export const TELEMETRY_TRANSPORT_FLUSH_TIMEOUT_MS = 1500;

export type TelemetryFlush =
  | ((options: { timeoutMs: number }) => Promise<void>)
  | null
  | undefined;

export function drainTelemetryWithDeadline(
  flushes: readonly TelemetryFlush[],
  deadlineMs: number = OBSERVABILITY_SHUTDOWN_DEADLINE_MS
): Promise<void> {
  const drain = Promise.allSettled(
    flushes.map(
      (flush) =>
        flush?.({ timeoutMs: TELEMETRY_TRANSPORT_FLUSH_TIMEOUT_MS }) ??
        Promise.resolve()
    )
  );
  return raceShutdownDeadline(drain, deadlineMs);
}

export async function raceShutdownDeadline(
  work: Promise<unknown>,
  deadlineMs: number = OBSERVABILITY_SHUTDOWN_DEADLINE_MS
): Promise<void> {
  let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  const deadline = new Promise<void>((resolve) => {
    deadlineTimer = setTimeout(resolve, deadlineMs);
    const maybeUnref = (deadlineTimer as { unref?: () => void }).unref;
    if (typeof maybeUnref === "function") {
      maybeUnref.call(deadlineTimer);
    }
  });
  const guardedWork = work.then(() => undefined);
  try {
    await Promise.race([guardedWork, deadline]);
  } finally {
    if (deadlineTimer != null) {
      clearTimeout(deadlineTimer);
    }
    guardedWork.catch(() => undefined);
  }
}
