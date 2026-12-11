"use client";

import {
  SUMMARY_CARD_MIN_PROPERTY,
  useSummaryCardColumns,
} from "@repo/app/shared/hooks/use-summary-card-columns";
import { useSummaryCardDensity } from "@repo/app/shared/hooks/use-summary-card-density";
import { useSummaryLabelBaseline } from "@repo/app/shared/hooks/use-summary-label-baseline";
import {
  CARD_DENSITY_VARIANT_CLASS,
  CardDensity,
} from "@repo/design-system/components/ui/card-density";
import { cn } from "@repo/design-system/lib/utils";
import type { CSSProperties, ReactNode } from "react";

/**
 * The per-card floor every summary strip lays out against, published as
 * `--summary-card-min`.
 *
 * This number is LOAD-BEARING, not decorative: the longest label the strips
 * shipped when it was chosen ("Non-subscription Cost") breaks onto a third line
 * at a 256px card, which overflows the two-line label reservation below and drops
 * that card's value out of its rank's shared baseline (ISS-4787, and its desktop
 * regression). So 260 carries about 4px of slack over the worst label we had when
 * it was measured — that label has since been shortened, which BUYS slack and
 * does not license lowering this. A longer metric label,
 * or a lower floor, reopens that defect — check a new label against this width
 * before adding it.
 */
const DEFAULT_CARD_MIN_WIDTH = 260;

const DENSE_CARD_MIN_WIDTH = 192;

const SUMMARY_CARD_LABEL_REFLOW_CLASS =
  "[&_[data-slot=card-description]]:block [&_[data-slot=metric-card-label-join]]:inline [&_[data-slot=metric-card-label-text]]:inline [&_[data-slot=metric-card-label-join]>button]:ml-0 [&_[data-slot=metric-card-label-join]>button]:align-top";

const MOBILE_PAIRED_COLUMN_COUNT = 2;

const SUMMARY_CARD_AUTO_FIT_TRACKS_CLASS =
  "md:grid-cols-[repeat(auto-fit,minmax(var(--summary-card-min),1fr))]";

export const SUMMARY_CARD_CLASS =
  "w-[var(--summary-card-min)] shrink-0 grow-0 basis-auto";

export const SUMMARY_CARD_STRETCH_CLASS =
  "shrink-0 grow basis-[var(--summary-card-min)]";

export const SUMMARY_CARD_SCROLL_CLASS =
  "min-w-0 max-w-full overflow-x-auto pb-1 [scrollbar-width:thin]";

const SUMMARY_CARD_WRAP_CLASS = "w-full";

const SUMMARY_CARD_LABEL_LEADING_CLASS =
  "[&_[data-slot=card-description]]:leading-4";

export const SUMMARY_CARD_LABEL_ROW_BASELINE_CLASS = `[&_[data-slot=card-description]]:min-h-[var(--summary-card-label-min,2rem)] ${SUMMARY_CARD_LABEL_LEADING_CLASS}`;

export function SummaryCardRow({
  children,
  className,
  density: pinnedDensity,
  minWidth,
  wrapBelow = false,
  busy = false,
}: {
  children: ReactNode;
  className?: string;
  density?: CardDensity;
  minWidth?: number;
  wrapBelow?: boolean;
  busy?: boolean;
}) {
  const { ref: rowRef } = useSummaryLabelBaseline();
  const measuredDensity = useSummaryCardDensity(rowRef, {
    belowMdColumns: wrapBelow ? MOBILE_PAIRED_COLUMN_COUNT : undefined,
    comfortableMinWidth: DEFAULT_CARD_MIN_WIDTH,
    compactMinWidth: DENSE_CARD_MIN_WIDTH,
    enabled: pinnedDensity === undefined,
  });
  const density =
    pinnedDensity ??
    (measuredDensity === CardDensity.Comfortable
      ? CardDensity.Comfortable
      : CardDensity.Compact);
  const resolvedMinWidth =
    minWidth ??
    (density === CardDensity.Compact
      ? DENSE_CARD_MIN_WIDTH
      : DEFAULT_CARD_MIN_WIDTH);
  useSummaryCardColumns(wrapBelow, rowRef, resolvedMinWidth);
  const style = {
    [SUMMARY_CARD_MIN_PROPERTY]: `${resolvedMinWidth}px`,
  } as CSSProperties;
  return (
    <div
      aria-busy={busy || undefined}
      className={cn(
        CARD_DENSITY_VARIANT_CLASS,
        SUMMARY_CARD_LABEL_REFLOW_CLASS,
        wrapBelow
          ? `grid grid-cols-2 gap-4 ${SUMMARY_CARD_AUTO_FIT_TRACKS_CLASS} max-md:[&>*:last-child:nth-child(odd)]:col-span-2`
          : "flex gap-4",
        SUMMARY_CARD_LABEL_ROW_BASELINE_CLASS,
        className
      )}
      data-density={density}
      ref={rowRef}
      style={style}
    >
      {children}
    </div>
  );
}

export function summaryCardClass(wrapBelow = false): string {
  return wrapBelow ? SUMMARY_CARD_WRAP_CLASS : SUMMARY_CARD_CLASS;
}

export function partialStripCardClass({
  anyCardHidden,
  cardClassName,
  wrapBelow = false,
}: {
  anyCardHidden: boolean;
  cardClassName?: string;
  wrapBelow?: boolean;
}): string {
  if (anyCardHidden) {
    return cn(
      cardClassName,
      wrapBelow ? SUMMARY_CARD_PARTIAL_WRAP_CLASS : SUMMARY_CARD_CLASS
    );
  }
  return cardClassName ?? summaryCardClass(wrapBelow);
}

const SUMMARY_CARD_PARTIAL_WRAP_CLASS = "w-full md:w-[var(--summary-card-min)]";

export const SUMMARY_CARD_SURFACE_BAND_PROPS = {
  cardClassName: SUMMARY_CARD_STRETCH_CLASS,
  className: SUMMARY_CARD_SCROLL_CLASS,
  wrapBelow: false,
} as const;
