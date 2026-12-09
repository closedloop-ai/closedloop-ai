import { resolveScrollParent } from "@repo/design-system/lib/scroll-parent";

export type Rect = { top: number; left: number; width: number; height: number };

export const CALLOUT_WIDTH = 344;
export const DOCK = 24;
export const SPOTLIGHT_PAD = 8;
export const OVERLAY_Z_INDEX = 61;
const SCROLL_HEADROOM = 56;

export const getScrollParent = resolveScrollParent;

export function measureRect(element: HTMLElement): Rect {
  const rect = element.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  };
}

export function rectsMatch(a: Rect | null, b: Rect | null): boolean {
  if (!(a && b)) {
    return a === b;
  }
  return (
    a.top === b.top &&
    a.left === b.left &&
    a.width === b.width &&
    a.height === b.height
  );
}

export function spotlightHole(rect: Rect | null): Rect | null {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  return {
    top: rect.top - SPOTLIGHT_PAD,
    left: rect.left - SPOTLIGHT_PAD,
    width: rect.width + SPOTLIGHT_PAD * 2,
    height: rect.height + SPOTLIGHT_PAD * 2,
  };
}

export function anchorScrollTop({
  containerScrollTop,
  containerTop,
  anchorTop,
}: {
  containerScrollTop: number;
  containerTop: number;
  anchorTop: number;
}): number {
  return Math.max(
    0,
    containerScrollTop + (anchorTop - containerTop) - SCROLL_HEADROOM
  );
}

export function skipTranslation(
  callout: Rect,
  target: Rect
): { dx: number; dy: number } {
  return {
    dx: target.left + target.width / 2 - (callout.left + callout.width / 2),
    dy: target.top + target.height / 2 - (callout.top + callout.height / 2),
  };
}
