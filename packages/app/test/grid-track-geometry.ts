import { parseGridTrackMinWidthsPx } from "@repo/design-system/lib/column-fold";

export function trackWidthsPx(gridTemplateColumns: string): number[] {
  const widths = parseGridTrackMinWidthsPx(gridTemplateColumns);
  if (!widths) {
    throw new Error(
      `Grid template has a track with no px minimum: "${gridTemplateColumns}"`
    );
  }
  return widths;
}

export function columnBoundariesPx(gridTemplateColumns: string): number[] {
  const boundaries: number[] = [];
  let cumulative = 0;
  for (const width of trackWidthsPx(gridTemplateColumns)) {
    cumulative += width;
    boundaries.push(cumulative);
  }
  return boundaries;
}
