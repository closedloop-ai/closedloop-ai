"use client";

import {
  gridTierQuery,
  matchesGridTier,
} from "@repo/app/shared/lib/summary-card-grid-tier";
import {
  CardDensity,
  type CardDensity as CardDensityValue,
} from "@repo/design-system/components/ui/card-density";
import { useIsomorphicLayoutEffect } from "@repo/design-system/hooks/use-isomorphic-layout-effect";
import type { RefObject } from "react";
import { useCallback, useState } from "react";

const useMeasureEffect = useIsomorphicLayoutEffect;

function fitsOneRank({
  cardCount,
  cardMinWidth,
  columnGap,
  trackWidth,
}: {
  cardCount: number;
  cardMinWidth: number;
  columnGap: number;
  trackWidth: number;
}): boolean {
  return cardCount * cardMinWidth + (cardCount - 1) * columnGap <= trackWidth;
}

export function resolveSummaryCardDensity({
  cardCount,
  columnGap,
  comfortableMinWidth,
  compactMinWidth,
  fixedColumns,
  trackWidth,
}: {
  cardCount: number;
  columnGap: number;
  comfortableMinWidth: number;
  compactMinWidth: number;
  fixedColumns?: number;
  trackWidth: number;
}): CardDensityValue | null {
  const inputsUsable =
    Number.isFinite(trackWidth) &&
    trackWidth > 0 &&
    Number.isInteger(cardCount) &&
    cardCount > 0 &&
    Number.isFinite(comfortableMinWidth) &&
    comfortableMinWidth > 0 &&
    Number.isFinite(compactMinWidth) &&
    compactMinWidth > 0 &&
    Number.isFinite(columnGap) &&
    columnGap >= 0;
  if (!inputsUsable) {
    return null;
  }
  if (fixedColumns !== undefined) {
    if (!(Number.isInteger(fixedColumns) && fixedColumns > 0)) {
      return null;
    }
    const cellWidth =
      (trackWidth - (fixedColumns - 1) * columnGap) / fixedColumns;
    return cellWidth >= comfortableMinWidth
      ? CardDensity.Comfortable
      : CardDensity.Compact;
  }
  if (
    fitsOneRank({
      cardCount,
      cardMinWidth: comfortableMinWidth,
      columnGap,
      trackWidth,
    })
  ) {
    return CardDensity.Comfortable;
  }
  if (
    fitsOneRank({
      cardCount,
      cardMinWidth: compactMinWidth,
      columnGap,
      trackWidth,
    })
  ) {
    return CardDensity.Compact;
  }
  return CardDensity.Comfortable;
}

export function useSummaryCardDensity(
  rowRef: RefObject<HTMLDivElement | null>,
  {
    comfortableMinWidth,
    compactMinWidth,
    belowMdColumns,
    enabled = true,
  }: {
    comfortableMinWidth: number;
    compactMinWidth: number;
    belowMdColumns?: number;
    enabled?: boolean;
  }
): CardDensityValue | null {
  const [density, setDensity] = useState<CardDensityValue | null>(null);

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) {
      return;
    }
    const computed = getComputedStyle(row);
    const trackWidth =
      row.clientWidth -
      (Number.parseFloat(computed.paddingLeft) || 0) -
      (Number.parseFloat(computed.paddingRight) || 0);
    const resolved = resolveSummaryCardDensity({
      cardCount: row.children.length,
      columnGap: Number.parseFloat(computed.columnGap) || 0,
      comfortableMinWidth,
      compactMinWidth,
      fixedColumns: matchesGridTier() ? undefined : belowMdColumns,
      trackWidth,
    });
    if (resolved === null) {
      return;
    }
    setDensity((current) => (current === resolved ? current : resolved));
  }, [belowMdColumns, comfortableMinWidth, compactMinWidth, rowRef]);

  useMeasureEffect(() => {
    const row = rowRef.current;
    if (!(enabled && row)) {
      setDensity(null);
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
    };
  }, [enabled, measure, rowRef]);

  return density;
}
