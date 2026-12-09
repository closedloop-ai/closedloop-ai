"use client";

import { useEffect, useRef } from "react";

export const LIVE_BRIDGE_INVALIDATION_THROTTLE_MS = 5000;

export const LIVE_BRIDGE_INSIGHTS_INVALIDATION_THROTTLE_MS = 60_000;

export type LiveBridgeFlush = {
  broad: boolean;
  ids: readonly string[];
};

export function useLiveQueryBridge<TChange>(params: {
  subscribe: ((onChange: (change: TChange) => void) => () => void) | undefined;
  getChangeId: (change: TChange) => string | undefined;
  flush: (coalesced: LiveBridgeFlush) => void;
  paused?: boolean;
  throttleMs?: number;
}): void {
  const { subscribe } = params;
  const paused = params.paused === true;
  const throttleMs = params.throttleMs ?? LIVE_BRIDGE_INVALIDATION_THROTTLE_MS;
  const flushRef = useRef(params.flush);
  const getChangeIdRef = useRef(params.getChangeId);
  const pausedRef = useRef(paused);
  const throttleMsRef = useRef(throttleMs);
  const resumeRef = useRef<(() => void) | null>(null);
  flushRef.current = params.flush;
  getChangeIdRef.current = params.getChangeId;
  pausedRef.current = paused;
  throttleMsRef.current = throttleMs;

  useEffect(() => {
    if (!subscribe) {
      return;
    }

    const blocked = () =>
      pausedRef.current ||
      (globalThis.document !== undefined &&
        globalThis.document.hidden === true);

    let pendingBroad = false;
    const pendingIds = new Set<string>();
    let lastInvalidatedAt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const hasPending = () => pendingBroad || pendingIds.size > 0;

    const invalidate = () => {
      timer = null;
      if (blocked()) {
        return;
      }
      const broad = pendingBroad;
      const ids = [...pendingIds];
      pendingBroad = false;
      pendingIds.clear();
      lastInvalidatedAt = Date.now();
      flushRef.current({ broad, ids });
    };

    const scheduleFlush = () => {
      if (blocked() || timer !== null) {
        return;
      }
      const wait = Math.max(
        0,
        throttleMsRef.current - (Date.now() - lastInvalidatedAt)
      );
      timer = setTimeout(invalidate, wait);
    };

    const handleChange = (change: TChange) => {
      const id = getChangeIdRef.current(change);
      if (id) {
        pendingIds.add(id);
      } else {
        pendingBroad = true;
      }
      scheduleFlush();
    };

    const handleResume = () => {
      if (!blocked() && hasPending()) {
        scheduleFlush();
      }
    };
    resumeRef.current = handleResume;

    const unsubscribe = subscribe(handleChange);
    if (globalThis.document !== undefined) {
      globalThis.document.addEventListener("visibilitychange", handleResume);
    }

    return () => {
      resumeRef.current = null;
      unsubscribe();
      if (globalThis.document !== undefined) {
        globalThis.document.removeEventListener(
          "visibilitychange",
          handleResume
        );
      }
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [subscribe]);

  useEffect(() => {
    if (!paused) {
      resumeRef.current?.();
    }
  }, [paused]);
}
