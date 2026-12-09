"use client";

import {
  cancelPendingHistoryScrollPosition,
  hasWebStoredScrollPosition,
  type PendingHistoryScrollSave,
  queueHistoryScrollPosition,
  readHistoryScrollPosition,
  writeHistoryScrollPosition,
} from "@repo/app/shared/lib/history-entry-scroll-position";
import {
  clampScrollRestoreTarget,
  computeMaxScrollTop,
  SESSIONS_SCROLL_RESTORE_MAX_ATTEMPTS,
} from "@repo/app/shared/lib/sessions-scroll-contract";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useViewStatePersistence } from "./use-view-state-persistence";

const DEBOUNCE_MS = 300;

export type ScrollRestoreContinuation = {
  hasMore: boolean;
  isFetching: boolean;
  isReady: boolean;
  loadedVersion: number;
  loadMore: () => void;
};

export type ScrollRestoreOptions = {
  restoreWhen?: boolean;
  historyStateKey?: string;
};

type RestoredFor = { container: HTMLElement; key: string | null };

type ContinuedRestoreRequest = {
  container: HTMLElement;
  key: string | null;
  version: number;
};

export function useScrollRestore(
  key: string | null,
  container: HTMLElement | null,
  continuation?: ScrollRestoreContinuation,
  options?: ScrollRestoreOptions
) {
  const historyStateKey = options?.historyStateKey;
  const historyScrollKey = historyStateKey === undefined ? null : key;
  const [savedPosition, setSavedPosition, clearPosition] =
    useViewStatePersistence<number>(
      historyStateKey === undefined ? key : null,
      0
    );
  const ownSaveRef = useRef<OwnSave | null>(null);
  const savePosition = useCallback(
    (position: number, from: HTMLElement) => {
      ownSaveRef.current = { container: from, key, position };
      setSavedPosition(position);
    },
    [key, setSavedPosition]
  );
  const cancelPendingSave = useSaveOnScroll({
    container,
    historyStateKey,
    historyScrollKey,
    savePosition,
  });
  useRestoreScroll({
    key,
    container,
    continuation,
    historyStateKey,
    ownSaveRef,
    restoreWhen: options?.restoreWhen ?? true,
    viewStatePosition: savedPosition,
  });

  const clearScrollState = useCallback(() => {
    cancelPendingSave();
    if (historyStateKey !== undefined && historyScrollKey !== null) {
      writeHistoryScrollPosition({
        stateKey: historyStateKey,
        scrollKey: historyScrollKey,
        scrollTop: 0,
      });
    }
    clearPosition();
  }, [cancelPendingSave, clearPosition, historyStateKey, historyScrollKey]);

  return { clearPosition: clearScrollState };
}

function useSaveOnScroll({
  container,
  historyStateKey,
  historyScrollKey,
  savePosition,
}: {
  container: HTMLElement | null;
  historyStateKey: string | undefined;
  historyScrollKey: string | null;
  savePosition: (position: number, from: HTMLElement) => void;
}) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScrollTopRef = useRef(0);
  const pendingHistorySaveRef = useRef<PendingHistoryScrollSave | null>(null);

  const handleScroll = useCallback(() => {
    if (!container) {
      return;
    }
    if (historyStateKey !== undefined) {
      if (historyScrollKey !== null) {
        queueHistoryScrollPosition(pendingHistorySaveRef, {
          stateKey: historyStateKey,
          scrollKey: historyScrollKey,
          scrollTop: container.scrollTop,
        });
      }
      return;
    }
    lastScrollTopRef.current = container.scrollTop;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      savePosition(lastScrollTopRef.current, container);
      timerRef.current = null;
    }, DEBOUNCE_MS);
  }, [container, historyStateKey, historyScrollKey, savePosition]);

  useEffect(() => {
    if (!container) {
      return;
    }
    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", handleScroll);
      if (historyStateKey !== undefined) {
        cancelPendingHistoryScrollPosition(pendingHistorySaveRef);
      } else if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        savePosition(lastScrollTopRef.current, container);
      }
    };
  }, [container, handleScroll, historyStateKey, savePosition]);

  return useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    cancelPendingHistoryScrollPosition(pendingHistorySaveRef);
  }, []);
}

function useRestoreScroll({
  key,
  container,
  continuation,
  historyStateKey,
  ownSaveRef,
  restoreWhen,
  viewStatePosition,
}: {
  key: string | null;
  container: HTMLElement | null;
  continuation: ScrollRestoreContinuation | undefined;
  historyStateKey: string | undefined;
  ownSaveRef: { current: OwnSave | null };
  restoreWhen: boolean;
  viewStatePosition: number;
}) {
  const stableContinuation = useStableContinuation(continuation);
  const restoredRef = useRef<RestoredFor | null>(null);
  const activeKeyRef = useRef(key);
  const frameRef = useRef<number | null>(null);
  const requestedAtRef = useRef<ContinuedRestoreRequest | null>(null);
  const pendingTargetRef = useRef<PendingTarget | null>(null);

  if (activeKeyRef.current !== key) {
    activeKeyRef.current = key;
    if (historyStateKey !== undefined) {
      restoredRef.current = null;
    }
  }

  useEffect(() => {
    const target = container;
    if (!(target && restoreWhen)) {
      return;
    }
    const keyedOnly = historyStateKey !== undefined;
    const isRestored = () => {
      const restored = restoredRef.current;
      return (
        restored?.key === key && (keyedOnly || restored.container === target)
      );
    };
    if (isRestored()) {
      return;
    }
    const markRestored = () => {
      restoredRef.current = { container: target, key };
    };
    const position = positionToRestore(historyStateKey, key, viewStatePosition);
    if (position === null) {
      if (keyedOnly) {
        markRestored();
      }
      return;
    }
    const ownSaveCheck = {
      key,
      ownSaveRef,
      pendingTargetRef,
      position,
      target,
    };
    recordPendingTarget(ownSaveCheck);
    if (settlesOnOwnSave(ownSaveCheck)) {
      markRestored();
      return;
    }
    if (stableContinuation && !stableContinuation.isReady) {
      return;
    }
    if (stableContinuation) {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        if (
          restoreContinuedPosition(
            target,
            key,
            position,
            stableContinuation,
            requestedAtRef
          )
        ) {
          markRestored();
        }
      });
    } else {
      scheduleBoundedRestore({
        target,
        position,
        frameRef,
        isRestored,
        markRestored,
        settlesOnGiveUp: keyedOnly,
      });
    }
    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [
    container,
    historyStateKey,
    key,
    ownSaveRef,
    restoreWhen,
    stableContinuation,
    viewStatePosition,
  ]);
}

function useStableContinuation(
  continuation: ScrollRestoreContinuation | undefined
): ScrollRestoreContinuation | undefined {
  const hasMore = continuation?.hasMore ?? false;
  const isFetching = continuation?.isFetching ?? false;
  const isReady = continuation?.isReady ?? false;
  const loadedVersion = continuation?.loadedVersion ?? 0;
  const loadMore = continuation?.loadMore;
  return useMemo(
    () =>
      loadMore === undefined
        ? undefined
        : { hasMore, isFetching, isReady, loadedVersion, loadMore },
    [hasMore, isFetching, isReady, loadedVersion, loadMore]
  );
}

function positionToRestore(
  historyStateKey: string | undefined,
  key: string | null,
  viewStatePosition: number
): number | null {
  if (historyStateKey === undefined) {
    return viewStatePosition === 0 ? null : viewStatePosition;
  }
  const stored =
    key === null ? null : readHistoryScrollPosition(historyStateKey, key);
  return hasWebStoredScrollPosition(stored) ? stored : null;
}

function scheduleBoundedRestore({
  target,
  position,
  frameRef,
  isRestored,
  markRestored,
  settlesOnGiveUp,
}: {
  target: HTMLElement;
  position: number;
  frameRef: { current: number | null };
  isRestored: () => boolean;
  markRestored: () => void;
  settlesOnGiveUp: boolean;
}) {
  let attempts = 0;

  function tryRestore() {
    if (isRestored()) {
      return;
    }
    attempts++;
    const maxScrollTop = computeMaxScrollTop(
      target.scrollHeight,
      target.clientHeight
    );
    if (maxScrollTop > 0) {
      target.scrollTop = clampScrollRestoreTarget(position, maxScrollTop);
      markRestored();
      return;
    }
    if (attempts >= SESSIONS_SCROLL_RESTORE_MAX_ATTEMPTS) {
      if (settlesOnGiveUp) {
        markRestored();
      }
      return;
    }
    frameRef.current = requestAnimationFrame(tryRestore);
  }

  frameRef.current = requestAnimationFrame(tryRestore);
}

function restoreContinuedPosition(
  target: HTMLElement,
  key: string | null,
  savedPosition: number,
  continuation: ScrollRestoreContinuation,
  requestedAtRef: { current: ContinuedRestoreRequest | null }
): boolean {
  const available = Math.max(0, target.scrollHeight - target.clientHeight);
  if (
    !continuation.isFetching &&
    (available >= savedPosition || !continuation.hasMore)
  ) {
    target.scrollTop = Math.min(savedPosition, available);
    return true;
  }
  const requested = requestedAtRef.current;
  if (
    !continuation.isFetching &&
    (requested?.container !== target ||
      requested.key !== key ||
      requested.version !== continuation.loadedVersion)
  ) {
    requestedAtRef.current = {
      container: target,
      key,
      version: continuation.loadedVersion,
    };
    continuation.loadMore();
  }
  return false;
}

type OwnSave = { container: HTMLElement; key: string | null; position: number };

type PendingTarget = { key: string | null; position: number };

type OwnSaveCheck = {
  key: string | null;
  ownSaveRef: { current: OwnSave | null };
  pendingTargetRef: { current: PendingTarget | null };
  position: number;
  target: HTMLElement;
};

function isOwnSaveTarget({
  key,
  ownSaveRef,
  position,
  target,
}: OwnSaveCheck): boolean {
  const ownSave = ownSaveRef.current;
  return (
    ownSave !== null &&
    ownSave.key === key &&
    ownSave.container === target &&
    ownSave.position === position
  );
}

function recordPendingTarget(check: OwnSaveCheck): void {
  if (!isOwnSaveTarget(check)) {
    check.pendingTargetRef.current = {
      key: check.key,
      position: check.position,
    };
  }
}

function settlesOnOwnSave(check: OwnSaveCheck): boolean {
  if (!isOwnSaveTarget(check)) {
    return false;
  }
  const pending = check.pendingTargetRef.current;
  return !(pending?.key === check.key && pending.position === check.position);
}
