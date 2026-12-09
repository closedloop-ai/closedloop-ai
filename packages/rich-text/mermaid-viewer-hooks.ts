"use client";

import { type RefObject, useEffect, useRef, useState } from "react";
import {
  type ContentBBox,
  fitNodeLabels,
  type SvgDimensions,
} from "./mermaid-viewer-utils";

export function useContainerSize(ref: RefObject<HTMLElement | null>): {
  width: number;
  height: number;
} {
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const target = ref.current;
    if (!target) {
      return;
    }
    const update = () =>
      setSize({ width: target.clientWidth, height: target.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(target);
    return () => observer.disconnect();
  }, [ref]);

  return size;
}

export function useFullscreen(wrapperRef: RefObject<HTMLElement | null>): {
  isFullscreen: boolean;
  toggle: () => void;
} {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    function onFullscreenChange() {
      setIsFullscreen(document.fullscreenElement === wrapperRef.current);
    }
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, [wrapperRef]);

  function toggle() {
    if (document.fullscreenElement === wrapperRef.current) {
      document.exitFullscreen();
    } else {
      wrapperRef.current?.requestFullscreen();
    }
  }

  return { isFullscreen, toggle };
}

export function useSvgMeasurements(
  contentRef: RefObject<HTMLDivElement | null>,
  scaleRef: RefObject<number>
): {
  naturalSize: SvgDimensions | null;
  contentBBox: ContentBBox | null;
} {
  const [naturalSize, setNaturalSize] = useState<SvgDimensions | null>(null);
  const [contentBBox, setContentBBox] = useState<ContentBBox | null>(null);

  useEffect(() => {
    const target = contentRef.current;
    if (!target) {
      return;
    }
    const update = () => {
      fitNodeLabels(target);
      const svg = target.querySelector("svg");
      if (!(svg instanceof SVGSVGElement)) {
        return;
      }
      const rect = svg.getBoundingClientRect();
      const currentScale = scaleRef.current || 1;
      const width = rect.width / currentScale;
      const height = rect.height / currentScale;
      if (width > 0 && height > 0) {
        setNaturalSize((prev) =>
          prev &&
          Math.abs(prev.width - width) < 0.5 &&
          Math.abs(prev.height - height) < 0.5
            ? prev
            : { width, height }
        );
      }
      try {
        const bbox = svg.getBBox();
        if (bbox.width > 0 && bbox.height > 0) {
          setContentBBox((prev) =>
            prev &&
            Math.abs(prev.x - bbox.x) < 0.5 &&
            Math.abs(prev.y - bbox.y) < 0.5 &&
            Math.abs(prev.width - bbox.width) < 0.5 &&
            Math.abs(prev.height - bbox.height) < 0.5
              ? prev
              : {
                  x: bbox.x,
                  y: bbox.y,
                  width: bbox.width,
                  height: bbox.height,
                }
          );
        }
      } catch {}
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(target, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [contentRef, scaleRef]);

  return { naturalSize, contentBBox };
}

export function useVisibleRegion({
  containerRef,
  contentRef,
  trigger,
}: {
  containerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  trigger: unknown;
}): ContentBBox | null {
  const [region, setRegion] = useState<ContentBBox | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `trigger` is a change sentinel; actual values are read from DOM
  useEffect(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!(container && content)) {
      return;
    }
    const svg = content.querySelector("svg");
    if (!(svg instanceof SVGSVGElement)) {
      return;
    }
    const ctm = svg.getScreenCTM();
    if (!ctm) {
      return;
    }
    const inverse = ctm.inverse();
    const containerRect = container.getBoundingClientRect();
    const tl = new DOMPoint(
      containerRect.left,
      containerRect.top
    ).matrixTransform(inverse);
    const br = new DOMPoint(
      containerRect.right,
      containerRect.bottom
    ).matrixTransform(inverse);
    setRegion({
      x: tl.x,
      y: tl.y,
      width: br.x - tl.x,
      height: br.y - tl.y,
    });
  }, [trigger]);

  return region;
}

export function useLatestRef<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
