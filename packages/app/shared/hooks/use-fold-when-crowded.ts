"use client";

import { useIsomorphicLayoutEffect } from "@repo/design-system/hooks/use-isomorphic-layout-effect";
import { useCallback, useRef, useState } from "react";

export function useFoldWhenCrowded<T extends HTMLElement>(
  enabled: boolean
): { folded: boolean; ref: (node: T | null) => void } {
  const [element, setElement] = useState<T | null>(null);
  const ref = useCallback((node: T | null) => setElement(node), []);
  const [folded, setFolded] = useState(false);
  const foldedRef = useRef(false);
  const oneLineWidth = useRef<number | null>(null);

  useIsomorphicLayoutEffect(() => {
    if (!(enabled && element)) {
      return;
    }
    const update = () => {
      const available = element.getBoundingClientRect().width;
      if (available === 0) {
        return;
      }
      if (!foldedRef.current) {
        const previous = element.style.width;
        element.style.width = "max-content";
        oneLineWidth.current = element.getBoundingClientRect().width;
        element.style.width = previous;
      }
      const next =
        oneLineWidth.current !== null && oneLineWidth.current > available;
      foldedRef.current = next;
      setFolded(next);
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(element);
    const content = new MutationObserver(update);
    content.observe(element, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    return () => {
      resize.disconnect();
      content.disconnect();
    };
  }, [element, enabled]);

  return { folded: enabled && folded, ref };
}
