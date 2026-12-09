import {
  clampScrollRestoreTarget,
  computeMaxScrollTop,
  hasStoredScrollPosition,
  SESSIONS_SCROLL_RESTORE_MAX_ATTEMPTS,
} from "@repo/app/shared/lib/sessions-scroll-contract";
import { useCallback, useLayoutEffect, useRef } from "react";

export const MAX_CONTENT_SCROLL_RESTORE_ATTEMPTS =
  SESSIONS_SCROLL_RESTORE_MAX_ATTEMPTS;
export const MAX_REMEMBERED_SCROLL_POSITIONS = 50;

type RememberedScroll = {
  contentViewport?: number;
  routeScroller?: number;
};

type ScrollSlot = keyof RememberedScroll;

const desktopContentScrollPositions = new Map<string, RememberedScroll>();

export function useContentScrollRestoration(activeNavScrollKey: string | null) {
  const contentViewportRef = useRef<HTMLDivElement | null>(null);
  const routeScrollerRef = useRef<HTMLElement | null>(null);
  const cancelRestoresRef = useRef(new Map<HTMLElement, () => void>());
  const restoredRef = useRef<{
    key: string;
    elements: Set<HTMLElement>;
  } | null>(null);
  const activeNavScrollKeyRef = useRef(activeNavScrollKey);

  const restoreInto = useCallback(
    (element: HTMLElement, slot: ScrollSlot, activeKey: string | null) => {
      if (!activeKey) {
        return;
      }
      if (!markRestoreAimed(restoredRef, activeKey, element)) {
        return;
      }
      const scrollTop = desktopContentScrollPositions.get(activeKey)?.[slot];
      if (!hasStoredScrollPosition(scrollTop)) {
        return;
      }
      cancelRestoresRef.current.get(element)?.();
      cancelRestoresRef.current.set(
        element,
        restoreContentScrollPosition(element, scrollTop, () => {
          releaseRestoreAim(restoredRef, activeKey, element);
        })
      );
    },
    []
  );

  const handleContentViewportScroll = useCallback(() => {
    rememberScrollPositionOf(
      activeNavScrollKeyRef.current,
      contentViewportRef.current,
      "contentViewport"
    );
  }, []);

  const handleRouteScrollerScroll = useCallback(() => {
    rememberScrollPositionOf(
      activeNavScrollKeyRef.current,
      routeScrollerRef.current,
      "routeScroller"
    );
  }, []);

  const registerRouteScroller = useCallback(
    (node: HTMLElement | null) => {
      const previous = routeScrollerRef.current;
      if (previous === node) {
        return;
      }
      previous?.removeEventListener("scroll", handleRouteScrollerScroll);
      routeScrollerRef.current = node;
      if (!node) {
        return;
      }
      node.addEventListener("scroll", handleRouteScrollerScroll, {
        passive: true,
      });
      restoreInto(node, "routeScroller", activeNavScrollKey);
    },
    [activeNavScrollKey, handleRouteScrollerScroll, restoreInto]
  );

  useLayoutEffect(() => {
    activeNavScrollKeyRef.current = activeNavScrollKey;
    restoredRef.current = null;
    const viewport = contentViewportRef.current;
    const routeScroller = routeScrollerRef.current;
    if (activeNavScrollKey && viewport) {
      restoreInto(viewport, "contentViewport", activeNavScrollKey);
    }
    if (activeNavScrollKey && routeScroller) {
      restoreInto(routeScroller, "routeScroller", activeNavScrollKey);
    }
    const cancelRestores = cancelRestoresRef.current;
    return () => {
      for (const cancelRestore of cancelRestores.values()) {
        cancelRestore();
      }
      cancelRestores.clear();
    };
  }, [activeNavScrollKey, restoreInto]);

  return {
    contentViewportRef,
    handleContentViewportScroll,
    registerRouteScroller,
  };
}

function markRestoreAimed(
  restoredRef: { current: { key: string; elements: Set<HTMLElement> } | null },
  activeKey: string,
  element: HTMLElement
): boolean {
  const restored = restoredRef.current;
  if (restored?.key !== activeKey) {
    restoredRef.current = { elements: new Set([element]), key: activeKey };
    return true;
  }
  if (restored.elements.has(element)) {
    return false;
  }
  restored.elements.add(element);
  return true;
}

function releaseRestoreAim(
  restoredRef: { current: { key: string; elements: Set<HTMLElement> } | null },
  activeKey: string,
  element: HTMLElement
): void {
  const restored = restoredRef.current;
  if (restored?.key !== activeKey) {
    return;
  }
  restored.elements.delete(element);
}

function rememberScrollPositionOf(
  activeNavScrollKey: string | null,
  element: HTMLElement | null,
  slot: ScrollSlot
): void {
  if (!(activeNavScrollKey && element)) {
    return;
  }
  rememberContentScrollPosition(activeNavScrollKey, element.scrollTop, slot);
}

function rememberContentScrollPosition(
  href: string,
  scrollTop: number,
  slot: ScrollSlot
): void {
  if (!Number.isFinite(scrollTop)) {
    return;
  }
  const remembered = desktopContentScrollPositions.get(href) ?? {};
  remembered[slot] = Math.max(0, scrollTop);
  desktopContentScrollPositions.set(href, remembered);
  while (desktopContentScrollPositions.size > MAX_REMEMBERED_SCROLL_POSITIONS) {
    const firstKey = desktopContentScrollPositions.keys().next().value;
    if (firstKey === undefined) {
      return;
    }
    desktopContentScrollPositions.delete(firstKey);
  }
}

export function restoreContentScrollPosition(
  element: HTMLElement,
  scrollTop: number,
  onUnsatisfied?: () => void
): () => void {
  let frame: number | null = null;
  let attempts = 0;
  let cancelled = false;

  function applyScroll() {
    if (cancelled) {
      return;
    }
    attempts += 1;
    const maxScrollTop = computeMaxScrollTop(
      element.scrollHeight,
      element.clientHeight
    );
    element.scrollTop = clampScrollRestoreTarget(scrollTop, maxScrollTop);
    if (!(scrollTop > 0 && element.scrollTop <= 0)) {
      return;
    }
    if (
      attempts < MAX_CONTENT_SCROLL_RESTORE_ATTEMPTS &&
      typeof globalThis.requestAnimationFrame === "function"
    ) {
      frame = globalThis.requestAnimationFrame(applyScroll);
      return;
    }
    onUnsatisfied?.();
  }

  applyScroll();
  return () => {
    cancelled = true;
    if (
      frame !== null &&
      typeof globalThis.cancelAnimationFrame === "function"
    ) {
      globalThis.cancelAnimationFrame(frame);
    }
  };
}
