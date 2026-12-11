import { useCallback, useEffect, useRef, useState } from "react";
import {
  LOCAL_SESSION_SOURCE_STATUSES,
  type LocalSessionSourceStatus,
  normalizeAgentMonitorLocalSessionSourceStatus,
} from "../../../shared/local-session-source-status";
import type { SessionsDisplayState } from "./sessions-summary-cards-state";

const TRANSIENT_PROBE_REJECTION_TOLERANCE = 1;
const TRANSIENT_PROBE_RETRY_DELAY_MS = 750;

export function useLocalSessionSourceStatus(): {
  status: LocalSessionSourceStatus;
  recheck: () => void;
} {
  const [status, setStatus] = useState<LocalSessionSourceStatus>(
    LOCAL_SESSION_SOURCE_STATUSES.starting
  );
  const refreshStatusRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let disposed = false;
    let consecutiveProbeRejections = 0;
    let transientRetryTimeoutId: ReturnType<typeof setTimeout> | null = null;
    const clearTransientRetry = () => {
      if (transientRetryTimeoutId !== null) {
        globalThis.clearTimeout(transientRetryTimeoutId);
        transientRetryTimeoutId = null;
      }
    };

    const refreshStatus = () => {
      if (disposed) {
        return;
      }
      const desktopApi = window.desktopApi;
      if (!desktopApi) {
        return;
      }
      if (typeof desktopApi.getAgentMonitorUrl !== "function") {
        return;
      }
      desktopApi
        .getAgentMonitorUrl()
        .then((payload) => {
          if (disposed) {
            return;
          }
          consecutiveProbeRejections = 0;
          clearTransientRetry();
          setStatus(normalizeAgentMonitorLocalSessionSourceStatus(payload));
        })
        .catch(() => {
          if (disposed) {
            return;
          }
          if (transientRetryTimeoutId !== null) {
            return;
          }
          consecutiveProbeRejections += 1;
          if (
            status === LOCAL_SESSION_SOURCE_STATUSES.ready &&
            consecutiveProbeRejections <= TRANSIENT_PROBE_REJECTION_TOLERANCE
          ) {
            clearTransientRetry();
            transientRetryTimeoutId = globalThis.setTimeout(() => {
              transientRetryTimeoutId = null;
              refreshStatus();
            }, TRANSIENT_PROBE_RETRY_DELAY_MS);
            return;
          }
          setStatus(LOCAL_SESSION_SOURCE_STATUSES.unavailable);
        });
    };
    refreshStatusRef.current = refreshStatus;

    refreshStatus();

    const unsubscribe = window.desktopApi?.onDbChanged?.(() => {
      refreshStatus();
    });
    const intervalId =
      status === LOCAL_SESSION_SOURCE_STATUSES.starting
        ? globalThis.setInterval(refreshStatus, 500)
        : null;

    const reprobeOnVisible = () => {
      if (
        globalThis.document !== undefined &&
        globalThis.document.visibilityState === "hidden"
      ) {
        return;
      }
      refreshStatus();
    };
    globalThis.window?.addEventListener("focus", reprobeOnVisible);
    globalThis.document?.addEventListener("visibilitychange", reprobeOnVisible);

    return () => {
      disposed = true;
      refreshStatusRef.current = () => undefined;
      clearTransientRetry();
      unsubscribe?.();
      globalThis.window?.removeEventListener("focus", reprobeOnVisible);
      globalThis.document?.removeEventListener(
        "visibilitychange",
        reprobeOnVisible
      );
      if (intervalId !== null) {
        globalThis.clearInterval(intervalId);
      }
    };
  }, [status]);

  const recheck = useCallback(() => {
    refreshStatusRef.current();
  }, []);

  return { status, recheck };
}

export function useSessionsReadGate({
  isCloudMode,
  canReadLocalSessions,
  ingestSettled,
}: {
  isCloudMode: boolean;
  canReadLocalSessions: boolean;
  ingestSettled: boolean;
}): boolean {
  const [localSourceProvenUp, setLocalSourceProvenUp] = useState(false);
  useEffect(() => {
    if ((canReadLocalSessions || ingestSettled) && !localSourceProvenUp) {
      setLocalSourceProvenUp(true);
    }
  }, [canReadLocalSessions, ingestSettled, localSourceProvenUp]);
  return isCloudMode || canReadLocalSessions || localSourceProvenUp;
}

export function getSessionsDisplayState(
  status: LocalSessionSourceStatus
): SessionsDisplayState {
  if (status === LOCAL_SESSION_SOURCE_STATUSES.starting) {
    return "starting";
  }
  if (status === LOCAL_SESSION_SOURCE_STATUSES.ready) {
    return "ready";
  }
  return "unavailable";
}

export function collapseStartingWhenDataHeld({
  rawDisplayState,
  hasHeldListData,
  ingestSettled,
}: {
  rawDisplayState: SessionsDisplayState;
  hasHeldListData: boolean;
  ingestSettled: boolean;
}): SessionsDisplayState {
  if (rawDisplayState !== "starting") {
    return rawDisplayState;
  }
  return hasHeldListData || ingestSettled ? "ready" : "starting";
}

export function isSessionsSourceStarting(
  displayState: SessionsDisplayState
): boolean {
  return displayState === "starting";
}
