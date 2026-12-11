import { useEffect, useState } from "react";
import { exponentialBackoffMs } from "../../shared/exponential-backoff";
import {
  RENDERER_WINDOW_GONE_MESSAGE,
  UNTRUSTED_IPC_SENDER_MESSAGE,
} from "../../shared/ipc-refusal-messages";
import type { OnboardingLocalStateWire } from "../../shared/onboarding-local-state-contract";
import { parseOnboardingLocalState } from "../../shared/onboarding-local-state-parse";
import { cleanIpcError } from "../clean-ipc-error";

export const ONBOARDING_LOCAL_STATE_POLL_MS = 5000;

export const ONBOARDING_LOCAL_STATE_BACKOFF_MAX_MS = 60_000;

export type OnboardingLocalStateRead =
  | { state: "loading" }
  | { state: "bridge-absent" }
  | { state: "forbidden" }
  | { state: "window-gone" }
  | { state: "failed" }
  | { state: "ready"; snapshot: OnboardingLocalStateWire };

function classifyReadFailure(
  error: unknown
): "forbidden" | "window-gone" | "failed" {
  const message = cleanIpcError(error, "");
  if (message === UNTRUSTED_IPC_SENDER_MESSAGE) {
    return "forbidden";
  }
  if (message === RENDERER_WINDOW_GONE_MESSAGE) {
    return "window-gone";
  }
  return "failed";
}

function describesCurrentRead(
  snapshot: OnboardingLocalStateWire,
  requestedAttemptId: string | undefined,
  heldRevision: number
): boolean {
  if (snapshot.analysisEta.inventoryRevision < heldRevision) {
    return false;
  }
  return !(
    snapshot.attemptId !== undefined &&
    requestedAttemptId !== undefined &&
    snapshot.attemptId !== requestedAttemptId
  );
}

export function useOnboardingLocalState(
  active: boolean,
  attemptId?: string
): OnboardingLocalStateRead {
  const [read, setRead] = useState<OnboardingLocalStateRead>({
    state: "loading",
  });

  useEffect(() => {
    if (!active) {
      setRead({ state: "loading" });
      return;
    }
    setRead({ state: "loading" });
    return startOnboardingLocalStatePoll(setRead, attemptId);
  }, [active, attemptId]);

  return read;
}

function nextDelay(consecutiveFailures: number): number {
  return exponentialBackoffMs(
    consecutiveFailures,
    ONBOARDING_LOCAL_STATE_POLL_MS,
    ONBOARDING_LOCAL_STATE_BACKOFF_MAX_MS
  );
}

function startOnboardingLocalStatePoll(
  setRead: (next: OnboardingLocalStateRead) => void,
  attemptId: string | undefined
): () => void {
  let cancelled = false;
  let inFlight = false;
  let consecutiveFailures = 0;
  let heldRevision = 0;
  let timer: number | undefined;

  const schedule = (delayMs: number): void => {
    timer = window.setTimeout(kick, delayMs);
  };

  const reportTransientFailure = (): void => {
    consecutiveFailures += 1;
    setRead({ state: "failed" });
    schedule(nextDelay(consecutiveFailures));
  };

  const accept = (raw: unknown): void => {
    const snapshot = parseOnboardingLocalState(raw);
    if (!snapshot) {
      reportTransientFailure();
      return;
    }
    if (!describesCurrentRead(snapshot, attemptId, heldRevision)) {
      schedule(ONBOARDING_LOCAL_STATE_POLL_MS);
      return;
    }
    heldRevision = snapshot.analysisEta.inventoryRevision;
    consecutiveFailures = 0;
    setRead({ state: "ready", snapshot });
    schedule(ONBOARDING_LOCAL_STATE_POLL_MS);
  };

  const reject = (error: unknown): void => {
    const failure = classifyReadFailure(error);
    if (failure === "failed") {
      reportTransientFailure();
      return;
    }
    setRead({ state: failure });
  };

  async function run(): Promise<void> {
    if (cancelled || inFlight) {
      return;
    }
    const getState = window.desktopApi?.getOnboardingLocalState;
    if (!getState) {
      setRead({ state: "bridge-absent" });
      return;
    }
    inFlight = true;
    try {
      const raw = await getState(attemptId ? { attemptId } : undefined);
      if (!cancelled) {
        accept(raw);
      }
    } catch (error) {
      if (!cancelled) {
        reject(error);
      }
    } finally {
      inFlight = false;
    }
  }

  function kick(): void {
    run().catch(() => {});
  }

  kick();

  return () => {
    cancelled = true;
    if (timer !== undefined) {
      window.clearTimeout(timer);
    }
  };
}
