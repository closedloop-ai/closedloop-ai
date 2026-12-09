import { SESSION_LIMIT_STALE_DISPLAY_AFTER_MS } from "@repo/app/session-limits/lib/freshness";
import {
  type SessionLimitsState,
  SessionLimitsStatus,
} from "@repo/app/session-limits/types";
import { useEffect, useState } from "react";

const REFRESH_INTERVAL_MS = SESSION_LIMIT_STALE_DISPLAY_AFTER_MS / 2;

const LOADING: SessionLimitsState = { status: SessionLimitsStatus.Loading };
const UNAVAILABLE: SessionLimitsState = {
  status: SessionLimitsStatus.Unavailable,
};

export function useSessionLimits(): SessionLimitsState {
  const [state, setState] = useState<SessionLimitsState>(LOADING);

  useEffect(() => {
    const getSessionLimits = window.desktopApi?.getSessionLimits;
    if (typeof getSessionLimits !== "function") {
      setState(UNAVAILABLE);
      return;
    }

    let cancelled = false;
    const load = () => {
      getSessionLimits()
        .then((snapshot) => {
          if (cancelled) {
            return;
          }
          setState(
            snapshot
              ? { status: SessionLimitsStatus.Ready, limits: snapshot }
              : UNAVAILABLE
          );
        })
        .catch(() => {
          if (!cancelled) {
            setState(UNAVAILABLE);
          }
        });
    };

    load();
    const timer = setInterval(load, REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return state;
}
