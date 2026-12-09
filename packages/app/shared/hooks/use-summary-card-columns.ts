"use client";

import {
  gridTierQuery,
  matchesGridTier,
} from "@repo/app/shared/lib/summary-card-grid-tier";
import { useIsomorphicLayoutEffect } from "@repo/design-system/hooks/use-isomorphic-layout-effect";
import type { RefObject } from "react";
import { useCallback, useRef } from "react";

export const SUMMARY_CARD_MIN_PROPERTY = "--summary-card-min";

const GRID_TEMPLATE_COLUMNS_PROPERTY = "grid-template-columns";

const MAX_TRAILING_EMPTY_CELLS = 1;

const useMeasureEffect = useIsomorphicLayoutEffect;

function readLengthPx(value: string | null | undefined): number | null {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed) ? parsed : null;
}

export function resolveSummaryCardColumns({
  availableWidth,
  cardCount,
  cardMinWidth,
  columnGap,
}: {
  availableWidth: number;
  cardCount: number;
  cardMinWidth: number;
  columnGap: number;
}): number | null {
  const inputsUsable =
    Number.isFinite(availableWidth) &&
    availableWidth > 0 &&
    Number.isInteger(cardCount) &&
    cardCount > 0 &&
    Number.isFinite(cardMinWidth) &&
    cardMinWidth > 0 &&
    Number.isFinite(columnGap) &&
    columnGap >= 0;
  if (!inputsUsable) {
    return null;
  }
  const fits = Math.floor(
    (availableWidth + columnGap) / (cardMinWidth + columnGap)
  );
  const widest = Math.min(cardCount, Math.max(1, fits));
  for (let columns = widest; columns > 1; columns--) {
    const trailingEmptyCells = (columns - (cardCount % columns)) % columns;
    if (trailingEmptyCells <= MAX_TRAILING_EMPTY_CELLS) {
      return columns;
    }
  }
  return 1;
}

export function useSummaryCardColumns(
  enabled: boolean,
  rowRef: RefObject<HTMLDivElement | null>,
  minWidthPx?: number
): void {
  const appliedTemplateRef = useRef<string | null>(null);

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) {
      return;
    }
    if (!matchesGridTier()) {
      if (appliedTemplateRef.current !== null) {
        appliedTemplateRef.current = null;
        row.style.removeProperty(GRID_TEMPLATE_COLUMNS_PROPERTY);
      }
      return;
    }
    const computed = getComputedStyle(row);
    const cardMinWidth =
      readLengthPx(row.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY)) ??
      readLengthPx(computed.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY));
    const availableWidth =
      row.clientWidth -
      (readLengthPx(computed.paddingLeft) ?? 0) -
      (readLengthPx(computed.paddingRight) ?? 0);
    const columns =
      cardMinWidth === null
        ? null
        : resolveSummaryCardColumns({
            availableWidth,
            cardCount: row.children.length,
            cardMinWidth,
            columnGap: readLengthPx(computed.columnGap) ?? 0,
          });
    const template =
      columns === null ? "" : `repeat(${columns}, minmax(0, 1fr))`;
    if (appliedTemplateRef.current === template) {
      return;
    }
    appliedTemplateRef.current = template;
    if (template === "") {
      row.style.removeProperty(GRID_TEMPLATE_COLUMNS_PROPERTY);
      return;
    }
    row.style.setProperty(GRID_TEMPLATE_COLUMNS_PROPERTY, template);
  }, [rowRef]);

  useMeasureEffect(() => {
    const row = rowRef.current;
    if (!(enabled && row)) {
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
    mutationObserver?.observe(row, { childList: true });

    const tierQuery = gridTierQuery();
    tierQuery?.addEventListener("change", measure);

    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      tierQuery?.removeEventListener("change", measure);
      row.style.removeProperty(GRID_TEMPLATE_COLUMNS_PROPERTY);
      appliedTemplateRef.current = null;
    };
  }, [enabled, measure, minWidthPx, rowRef]);
}
