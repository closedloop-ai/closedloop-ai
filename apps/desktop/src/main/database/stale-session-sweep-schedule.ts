import type { StaleSessionSweepResult } from "./session-maintenance.js";

export const STALE_SESSION_SWEEP_INTERVAL_MS = 5 * 60_000;

export type StaleSessionSweepSchedule = {
  sweepOnce(): Promise<void>;
  stop(): void;
};

export function startStaleSessionSweepSchedule(options: {
  sweep: () => Promise<StaleSessionSweepResult>;
  onSwept: (sessionId: string) => void;
  log: (message: string) => void;
  intervalMs?: number;
}): StaleSessionSweepSchedule {
  let inFlight: Promise<void> | null = null;
  let lastLoggedHeldBack = 0;

  async function runSweep(): Promise<void> {
    try {
      const { swept, sweptIds, heldBack } = await options.sweep();
      if (swept > 0) {
        options.log(
          `stale-session sweep: swept ${swept} idle session(s) to inactive/error`
        );
      }
      if (heldBack > 0 && heldBack !== lastLoggedHeldBack) {
        options.log(
          `stale-session sweep: held back ${heldBack} stale session(s) with non-canonical timestamps; they stay active`
        );
      }
      lastLoggedHeldBack = heldBack;
      for (const sessionId of sweptIds) {
        options.onSwept(sessionId);
      }
    } catch (error) {
      options.log(
        `stale-session sweep failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  function sweepOnce(): Promise<void> {
    if (inFlight === null) {
      inFlight = runSweep().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  const timer = setInterval(() => {
    sweepOnce().catch(() => undefined);
  }, options.intervalMs ?? STALE_SESSION_SWEEP_INTERVAL_MS);
  timer.unref?.();

  return {
    sweepOnce,
    stop(): void {
      clearInterval(timer);
    },
  };
}
