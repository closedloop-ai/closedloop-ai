"use client";

import { useEffect, useRef, useState } from "react";

type ScrollFadeAxis = "vertical" | "horizontal";

type ScrollFade = {
  ref: React.RefObject<HTMLDivElement | null>;
  showTopFade: boolean;
  showBottomFade: boolean;
  isScrollable: boolean;
};

const SCROLL_EPSILON = 1;

export function useScrollFade(axis: ScrollFadeAxis = "vertical"): ScrollFade {
  const ref = useRef<HTMLDivElement | null>(null);
  const [showTopFade, setShowTopFade] = useState(false);
  const [showBottomFade, setShowBottomFade] = useState(false);
  const [canScroll, setCanScroll] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }

    const update = () => {
      const isHorizontal = axis === "horizontal";
      const scrollStart = isHorizontal ? element.scrollLeft : element.scrollTop;
      const scrollSize = isHorizontal
        ? element.scrollWidth
        : element.scrollHeight;
      const clientSize = isHorizontal
        ? element.clientWidth
        : element.clientHeight;
      const maxScroll = scrollSize - clientSize;
      if (maxScroll <= SCROLL_EPSILON || !isScrollable(element, axis)) {
        setCanScroll(false);
        setShowTopFade(false);
        setShowBottomFade(false);
        return;
      }
      setCanScroll(true);
      setShowTopFade(scrollStart > SCROLL_EPSILON);
      setShowBottomFade(scrollStart < maxScroll - SCROLL_EPSILON);
    };

    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (resizeObserver) {
      resizeObserver.observe(element);
      for (const child of Array.from(element.children)) {
        resizeObserver.observe(child);
      }
    }

    const mutationObserver =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            if (resizeObserver) {
              for (const child of Array.from(element.children)) {
                resizeObserver.observe(child);
              }
            }
            update();
          });
    mutationObserver?.observe(element, { childList: true });

    element.addEventListener("scroll", update, { passive: true });
    update();

    return () => {
      element.removeEventListener("scroll", update);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [axis]);

  return { ref, showTopFade, showBottomFade, isScrollable: canScroll };
}

function isScrollable(element: HTMLElement, axis: ScrollFadeAxis): boolean {
  const style = getComputedStyle(element);
  const overflow = axis === "horizontal" ? style.overflowX : style.overflowY;
  return overflow === "auto" || overflow === "scroll" || overflow === "overlay";
}
