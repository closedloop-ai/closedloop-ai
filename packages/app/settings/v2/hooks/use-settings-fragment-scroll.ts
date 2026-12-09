"use client";

import { useEffect } from "react";

export const FRAGMENT_TARGET_WAIT_MS = 10_000;

export function useSettingsFragmentScroll(): void {
  useEffect(() => {
    const targetId = readFragmentId(globalThis.location?.hash ?? "");
    if (targetId === null) {
      return;
    }
    if (revealFragmentTarget(targetId)) {
      return;
    }

    const observer = new MutationObserver(() => {
      if (revealFragmentTarget(targetId)) {
        stop();
      }
    });
    const timeout = globalThis.setTimeout(() => {
      stop();
      revealFragmentTarget(targetId, { ignoreLoading: true });
    }, FRAGMENT_TARGET_WAIT_MS);
    function stop() {
      observer.disconnect();
      globalThis.clearTimeout(timeout);
    }
    observer.observe(globalThis.document.body, {
      childList: true,
      subtree: true,
    });
    return stop;
  }, []);
}

function readFragmentId(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (raw.length === 0 || raw.startsWith("/")) {
    return null;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function revealFragmentTarget(
  targetId: string,
  { ignoreLoading = false }: { ignoreLoading?: boolean } = {}
): boolean {
  const target = globalThis.document.getElementById(targetId);
  if (target === null) {
    return false;
  }
  if (
    !ignoreLoading &&
    globalThis.document.querySelector(PANEL_LOADING_SELECTOR) !== null
  ) {
    return false;
  }
  target.scrollIntoView({ block: "start" });
  target.focus({ preventScroll: true });
  return true;
}

const PANEL_LOADING_SELECTOR = '[data-settings-panel-data-state="loading"]';
