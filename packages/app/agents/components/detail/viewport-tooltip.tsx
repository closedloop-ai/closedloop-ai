"use client";

import { clamp } from "@repo/api/src/utils/math";
import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

const TOOLTIP_VIEWPORT_PADDING = 12;
const TOOLTIP_ANCHOR_GAP = 8;

export type TooltipAnchor = {
  bottom: number;
  height: number;
  left: number;
  right: number;
  top: number;
  width: number;
};

export type ViewportTooltipPlacement = "above" | "below";

const REACH_CLASS = "reach";

export function getTimelineTooltipAnchor(control: HTMLElement): TooltipAnchor {
  const anchor = getTooltipAnchor(control);
  const strip = control.parentElement;
  if (!(strip && control.classList.contains(REACH_CLASS))) {
    return anchor;
  }
  const stripRect = strip.getBoundingClientRect();
  if (stripRect.height <= 0) {
    return anchor;
  }
  const paddingTop = Number.parseFloat(
    getComputedStyle(strip).paddingTop || "0"
  );
  const top = stripRect.top + (Number.isFinite(paddingTop) ? paddingTop : 0);
  if (!(top < anchor.top)) {
    return anchor;
  }
  return { ...anchor, height: anchor.bottom - top, top };
}

export function getTooltipAnchor(element: HTMLElement): TooltipAnchor {
  const rect = element.getBoundingClientRect();
  return {
    bottom: rect.bottom,
    height: rect.height,
    left: rect.left,
    right: rect.right,
    top: rect.top,
    width: rect.width,
  };
}

export function useViewportTooltipStyle(anchor: TooltipAnchor) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [style, setStyle] = useState<CSSProperties>(() =>
    getHiddenTooltipStyle(anchor)
  );
  const [placement, setPlacement] = useState<ViewportTooltipPlacement>("below");

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    const rect = node.getBoundingClientRect();
    const measured = getMeasuredTooltipStyle(anchor, rect.width, rect.height);
    setPlacement(measured.placement);
    setStyle(measured.style);
  }, [anchor]);

  return { placement, ref, style };
}

export function ViewportTooltipPortal({
  children,
}: Readonly<{ children: ReactNode }>) {
  if (globalThis.document === undefined) {
    return null;
  }

  return createPortal(children, globalThis.document.body);
}

function getHiddenTooltipStyle(anchor: TooltipAnchor): CSSProperties {
  return {
    bottom: "auto",
    left: anchor.left,
    position: "fixed",
    top: anchor.bottom + TOOLTIP_ANCHOR_GAP,
    transform: "none",
    visibility: "hidden",
  };
}

function getMeasuredTooltipStyle(
  anchor: TooltipAnchor,
  tooltipWidth: number,
  tooltipHeight: number
): { placement: ViewportTooltipPlacement; style: CSSProperties } {
  const viewportWidth = globalThis.innerWidth;
  const viewportHeight = globalThis.innerHeight;
  const maxLeft = Math.max(
    TOOLTIP_VIEWPORT_PADDING,
    viewportWidth - tooltipWidth - TOOLTIP_VIEWPORT_PADDING
  );
  const centerLeft = anchor.left + anchor.width / 2 - tooltipWidth / 2;
  const left = clamp(centerLeft, TOOLTIP_VIEWPORT_PADDING, maxLeft);
  const topAbove = anchor.top - tooltipHeight - TOOLTIP_ANCHOR_GAP;
  const topBelow = anchor.bottom + TOOLTIP_ANCHOR_GAP;
  const placement: ViewportTooltipPlacement =
    topAbove >= TOOLTIP_VIEWPORT_PADDING ? "above" : "below";
  const rawTop = placement === "above" ? topAbove : topBelow;
  const maxTop = Math.max(
    TOOLTIP_VIEWPORT_PADDING,
    viewportHeight - tooltipHeight - TOOLTIP_VIEWPORT_PADDING
  );

  return {
    placement,
    style: {
      bottom: "auto",
      left,
      maxHeight: `calc(100vh - ${TOOLTIP_VIEWPORT_PADDING * 2}px)`,
      position: "fixed",
      top: clamp(rawTop, TOOLTIP_VIEWPORT_PADDING, maxTop),
      transform: "none",
      visibility: "visible",
    },
  };
}
