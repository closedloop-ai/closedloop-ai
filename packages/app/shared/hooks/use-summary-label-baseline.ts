"use client";

import { useIsomorphicLayoutEffect } from "@repo/design-system/hooks/use-isomorphic-layout-effect";
import { useCallback, useRef } from "react";

export const SUMMARY_CARD_LABEL_MIN_PROPERTY = "--summary-card-label-min";

const LABEL_REGION_SELECTOR = '[data-slot="card-description"]';

const useMeasureEffect = useIsomorphicLayoutEffect;

export function useSummaryLabelBaseline(): {
  ref: React.RefObject<HTMLDivElement | null>;
} {
  const ref = useRef<HTMLDivElement | null>(null);

  const measure = useCallback(() => {
    const row = ref.current;
    if (!row) {
      return;
    }
    row.style.setProperty(SUMMARY_CARD_LABEL_MIN_PROPERTY, "0px");
    let tallest = 0;
    for (const region of row.querySelectorAll<HTMLElement>(
      LABEL_REGION_SELECTOR
    )) {
      tallest = Math.max(tallest, region.getBoundingClientRect().height);
    }
    if (tallest <= 0) {
      row.style.removeProperty(SUMMARY_CARD_LABEL_MIN_PROPERTY);
      return;
    }
    row.style.setProperty(
      SUMMARY_CARD_LABEL_MIN_PROPERTY,
      `${Math.ceil(tallest)}px`
    );
  }, []);

  useMeasureEffect(() => {
    const row = ref.current;
    if (!row) {
      return;
    }
    measure();

    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    resizeObserver?.observe(row);

    const mutationObserver =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(measure);
    mutationObserver?.observe(row, { childList: true, subtree: true });

    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      row.style.removeProperty(SUMMARY_CARD_LABEL_MIN_PROPERTY);
    };
  }, [measure]);

  return { ref };
}
