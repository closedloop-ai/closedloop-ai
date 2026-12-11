"use client";

import { clamp } from "@repo/api/src/utils/math";
import { cn } from "@repo/design-system/lib/utils";
import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

export type TimelineTipAnchor = {
  top: number;
  bottom: number;
  left: number;
  width: number;
};

const VIEWPORT_PADDING = 12;
const ANCHOR_GAP = 8;

export function tipAnchorFromElement(element: HTMLElement): TimelineTipAnchor {
  const rect = element.getBoundingClientRect();
  return {
    top: rect.top,
    bottom: rect.bottom,
    left: rect.left,
    width: rect.width,
  };
}

export function TimelineTipPortal({
  anchor,
  className,
  children,
}: {
  anchor: TimelineTipAnchor;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [style, setStyle] = useState<CSSProperties>(() => ({
    left: anchor.left,
    position: "fixed",
    top: anchor.bottom + ANCHOR_GAP,
    visibility: "hidden",
  }));

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    const { width, height } = node.getBoundingClientRect();
    const viewportWidth = globalThis.innerWidth;
    const viewportHeight = globalThis.innerHeight;
    const maxLeft = Math.max(
      VIEWPORT_PADDING,
      viewportWidth - width - VIEWPORT_PADDING
    );
    const left = clamp(
      anchor.left + anchor.width / 2 - width / 2,
      VIEWPORT_PADDING,
      maxLeft
    );
    const topAbove = anchor.top - height - ANCHOR_GAP;
    const topBelow = anchor.bottom + ANCHOR_GAP;
    const maxTop = Math.max(
      VIEWPORT_PADDING,
      viewportHeight - height - VIEWPORT_PADDING
    );
    setStyle({
      left,
      maxHeight: `calc(100vh - ${VIEWPORT_PADDING * 2}px)`,
      position: "fixed",
      top: clamp(
        topAbove >= VIEWPORT_PADDING ? topAbove : topBelow,
        VIEWPORT_PADDING,
        maxTop
      ),
      visibility: "visible",
    });
  }, [anchor]);

  if (globalThis.document === undefined) {
    return null;
  }

  return createPortal(
    <div
      className={cn("bq-tip bq-tip-fixed", className)}
      ref={ref}
      style={style}
    >
      {children}
    </div>,
    globalThis.document.body
  );
}
