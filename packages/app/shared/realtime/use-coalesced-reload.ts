"use client";

import { useCallback, useEffect, useRef } from "react";

export function useCoalescedReload(reload: () => Promise<unknown>): () => void {
  const latest = useRef(reload);
  useEffect(() => {
    latest.current = reload;
  });
  const state = useRef({ inFlight: false, again: false });
  return useCallback(function run() {
    if (state.current.inFlight) {
      state.current.again = true;
      return;
    }
    state.current.inFlight = true;
    const settle = () => {
      state.current.inFlight = false;
      if (state.current.again) {
        state.current.again = false;
        run();
      }
    };
    latest.current().then(settle, settle);
  }, []);
}
