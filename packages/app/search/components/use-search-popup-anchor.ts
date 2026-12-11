"use client";

import {
  type CSSProperties,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export function useSearchPopupAnchor(open: boolean): {
  anchorRef: RefObject<HTMLDivElement | null>;
  popupStyle: CSSProperties;
} {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const measuredRef = useRef<SearchPopupAnchor | null>(null);
  const [anchor, setAnchor] = useState<SearchPopupAnchor | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      measuredRef.current = null;
      setAnchor(null);
      return;
    }

    const view = globalThis.window;
    if (view === undefined) {
      return;
    }

    const measure = () => {
      const node = anchorRef.current;
      if (!node) {
        return;
      }
      const next = readAnchor(node, view.innerHeight);
      if (isSameAnchor(measuredRef.current, next)) {
        return;
      }
      measuredRef.current = next;
      setAnchor(next);
    };

    measure();

    view.addEventListener("scroll", measure, true);
    view.addEventListener("resize", measure);

    const observer = view.ResizeObserver
      ? new view.ResizeObserver(measure)
      : null;
    if (observer && anchorRef.current) {
      observer.observe(anchorRef.current);
    }

    const stopFrameLoop = startFrameLoop(view, measure);

    return () => {
      view.removeEventListener("scroll", measure, true);
      view.removeEventListener("resize", measure);
      observer?.disconnect();
      stopFrameLoop();
    };
  }, [open]);

  return { anchorRef, popupStyle: toPopupStyle(anchor) };
}

export const SearchPopupPlacement = {
  Above: "above",
  Below: "below",
} as const;
export type SearchPopupPlacement =
  (typeof SearchPopupPlacement)[keyof typeof SearchPopupPlacement];

export type SearchPopupAnchor = {
  left: number;
  width: number;
  maxHeight: number;
  offset: number;
  placement: SearchPopupPlacement;
};

const POPUP_INSET_X = 8;
const POPUP_GAP_Y = 4;
const POPUP_VIEWPORT_MARGIN = 8;
const POPUP_MIN_HEIGHT = 120;

function readAnchor(
  node: HTMLElement,
  viewportHeight: number
): SearchPopupAnchor {
  const rect = node.getBoundingClientRect();
  const spaceBelow =
    viewportHeight - rect.bottom - POPUP_GAP_Y - POPUP_VIEWPORT_MARGIN;
  const spaceAbove = rect.top - POPUP_GAP_Y - POPUP_VIEWPORT_MARGIN;
  const placeAbove = spaceBelow < POPUP_MIN_HEIGHT && spaceAbove > spaceBelow;

  return {
    left: rect.left + POPUP_INSET_X,
    maxHeight: Math.max(0, placeAbove ? spaceAbove : spaceBelow),
    offset: placeAbove
      ? viewportHeight - rect.top + POPUP_GAP_Y
      : rect.bottom + POPUP_GAP_Y,
    placement: placeAbove
      ? SearchPopupPlacement.Above
      : SearchPopupPlacement.Below,
    width: Math.max(0, rect.width - POPUP_INSET_X * 2),
  };
}

function isSameAnchor(
  previous: SearchPopupAnchor | null,
  next: SearchPopupAnchor
): boolean {
  return (
    previous !== null &&
    previous.left === next.left &&
    previous.offset === next.offset &&
    previous.placement === next.placement &&
    previous.maxHeight === next.maxHeight &&
    previous.width === next.width
  );
}

function startFrameLoop(view: Window, measure: () => void): () => void {
  if (typeof view.requestAnimationFrame !== "function") {
    return () => {};
  }

  let frame = view.requestAnimationFrame(function tick() {
    measure();
    frame = view.requestAnimationFrame(tick);
  });

  return () => view.cancelAnimationFrame(frame);
}

function toPopupStyle(anchor: SearchPopupAnchor | null): CSSProperties {
  if (anchor === null) {
    return { position: "fixed", visibility: "hidden" };
  }

  const edge =
    anchor.placement === SearchPopupPlacement.Above
      ? { bottom: anchor.offset }
      : { top: anchor.offset };

  return {
    left: anchor.left,
    maxHeight: anchor.maxHeight,
    position: "fixed",
    width: anchor.width,
    ...edge,
  };
}
