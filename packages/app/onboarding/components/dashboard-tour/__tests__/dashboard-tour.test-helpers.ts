import { vi } from "vitest";
import { OVERLAY_Z_INDEX } from "../dashboard-tour-geometry";

export const SKIP_ANIMATION_MS = 460;

const mountedNodes: HTMLElement[] = [];

const originalScrollToDescriptor = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "scrollTo"
);

export function stubScrollTo(): void {
  Element.prototype.scrollTo = vi.fn();
}

export function restoreTourDom(): void {
  if (originalScrollToDescriptor) {
    Object.defineProperty(
      Element.prototype,
      "scrollTo",
      originalScrollToDescriptor
    );
  } else {
    Reflect.deleteProperty(Element.prototype, "scrollTo");
  }
  for (const node of mountedNodes.splice(0)) {
    node.remove();
  }
}

export function stubMeasuredSize(
  element: HTMLElement,
  size: { width: number; height: number }
): void {
  element.getBoundingClientRect = () =>
    ({
      top: 0,
      left: 0,
      right: size.width,
      bottom: size.height,
      width: size.width,
      height: size.height,
      x: 0,
      y: 0,
    }) as DOMRect;
}

export function mountAnchor(sel: string): HTMLElement {
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  const anchor = document.createElement("div");
  anchor.setAttribute("data-tour", sel);
  scroller.append(anchor);
  document.body.append(scroller);
  mountedNodes.push(scroller);
  return anchor;
}

export function mountSkipTargetButton(): HTMLElement {
  const button = document.createElement("button");
  button.setAttribute("data-tour-btn", "");
  document.body.append(button);
  mountedNodes.push(button);
  return button;
}

export function overlayLayer(container: HTMLElement): HTMLElement {
  const layer = Array.from(container.querySelectorAll<HTMLElement>("div")).find(
    (element) => element.style.zIndex === String(OVERLAY_Z_INDEX)
  );
  if (!layer) {
    throw new Error("the tour rendered no scrim or spotlight layer");
  }
  return layer;
}

const DOT_HEIGHT = "6px";
const DOT_RADIUS = "999px";

export function progressDots(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("span")).filter(
    (span) =>
      span.style.height === DOT_HEIGHT && span.style.borderRadius === DOT_RADIUS
  );
}
