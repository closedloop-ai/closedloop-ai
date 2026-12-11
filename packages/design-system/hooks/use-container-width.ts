"use client";

import { useIsomorphicLayoutEffect } from "@closedloop-ai/design-system/hooks/use-isomorphic-layout-effect";
import { useCallback, useState } from "react";

const useMeasureEffect = useIsomorphicLayoutEffect;

const DEFAULT_WIDTH = 1024;

export function useContainerWidth<T extends HTMLElement>(): {
  ref: (node: T | null) => void;
  width: number;
  measured: boolean;
} {
  const [element, setElement] = useState<T | null>(null);
  const ref = useCallback((node: T | null) => {
    setElement(node);
  }, []);
  const [width, setWidth] = useState<number>(DEFAULT_WIDTH);
  const [measured, setMeasured] = useState(false);

  useMeasureEffect(() => {
    if (!element) {
      return;
    }
    const initialWidth = measureContentBoxWidth(element);
    if (initialWidth > 0) {
      setWidth(initialWidth);
      setMeasured(true);
    }
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      if (entry.contentRect.width > 0) {
        setWidth(entry.contentRect.width);
        setMeasured(true);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  return { ref, width, measured };
}

function measureContentBoxWidth(element: HTMLElement): number {
  const borderBoxWidth = element.getBoundingClientRect().width;
  const style = globalThis.getComputedStyle(element);
  const horizontalInset =
    toFiniteLengthPx(style.paddingLeft) +
    toFiniteLengthPx(style.paddingRight) +
    toFiniteLengthPx(style.borderLeftWidth) +
    toFiniteLengthPx(style.borderRightWidth);
  return Math.max(0, borderBoxWidth - horizontalInset);
}

function toFiniteLengthPx(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
