import { useEffect, useState } from "react";
import { exponentialBackoffMs } from "../../shared/exponential-backoff";
import type { TranscriptSyncStatusSnapshot } from "../../shared/transcript-sync-status-contract";

export type TranscriptSyncStatusRead =
  | { state: "loading" }
  | { state: "unavailable" }
  | { state: "ready"; snapshot: TranscriptSyncStatusSnapshot };

export const TRANSCRIPT_SYNC_POLL_MS = 5000;

export const TRANSCRIPT_SYNC_BACKOFF_MAX_MS = 60_000;

export function useTranscriptSyncStatus(): TranscriptSyncStatusRead {
  const [read, setRead] = useState<TranscriptSyncStatusRead>({
    state: "loading",
  });

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let consecutiveFailures = 0;
    let timer: number | undefined;

    function schedule(delayMs: number): void {
      timer = window.setTimeout(kick, delayMs);
    }

    function kick(): void {
      run().catch(() => {});
    }

    async function run(): Promise<void> {
      if (cancelled || inFlight) {
        return;
      }
      const getStatus = window.desktopApi?.getTranscriptSyncStatus;
      if (!getStatus) {
        setRead({ state: "unavailable" });
        return;
      }
      inFlight = true;
      try {
        const snapshot = await getStatus();
        if (cancelled) {
          return;
        }
        consecutiveFailures = 0;
        setRead({ state: "ready", snapshot });
        schedule(TRANSCRIPT_SYNC_POLL_MS);
      } catch {
        if (cancelled) {
          return;
        }
        consecutiveFailures += 1;
        setRead({ state: "unavailable" });
        schedule(
          exponentialBackoffMs(
            consecutiveFailures,
            TRANSCRIPT_SYNC_POLL_MS,
            TRANSCRIPT_SYNC_BACKOFF_MAX_MS
          )
        );
      } finally {
        inFlight = false;
      }
    }

    kick();

    return () => {
      cancelled = true;
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    };
  }, []);

  return read;
}
