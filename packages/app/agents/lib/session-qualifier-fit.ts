const QUALIFIER_CHIP_CHAR_WIDTH_PX = 6.5;

const QUALIFIER_CHIP_CHROME_PX = 34;

const QUALIFIER_CHIP_GAP_PX = 4;

const QUALIFIER_OVERFLOW_CHIP_WIDTH_PX = 44;

export function resolveVisibleQualifierCount(
  labels: readonly string[],
  availableWidthPx: number,
  geometry: ChipFitGeometry = TONE_BADGE_FIT_GEOMETRY
): number {
  if (labels.length <= 1) {
    return labels.length;
  }
  if (!(Number.isFinite(availableWidthPx) && availableWidthPx > 0)) {
    return 1;
  }
  let usedPx = 0;
  for (const [index, label] of labels.entries()) {
    const chipPx =
      estimateQualifierChipWidthPx(label, geometry) +
      (index === 0 ? 0 : QUALIFIER_CHIP_GAP_PX);
    const isLast = index === labels.length - 1;
    const reservePx = isLast
      ? 0
      : QUALIFIER_CHIP_GAP_PX + QUALIFIER_OVERFLOW_CHIP_WIDTH_PX;
    if (usedPx + chipPx + reservePx > availableWidthPx) {
      return Math.max(1, index);
    }
    usedPx += chipPx;
  }
  return labels.length;
}

export function estimateQualifierChipWidthPx(
  label: string,
  geometry: ChipFitGeometry = TONE_BADGE_FIT_GEOMETRY
): number {
  return label.length * geometry.charWidthPx + geometry.chromePx;
}

export type ChipFitGeometry = Readonly<{
  charWidthPx: number;
  chromePx: number;
}>;

export const TONE_BADGE_FIT_GEOMETRY: ChipFitGeometry = {
  charWidthPx: QUALIFIER_CHIP_CHAR_WIDTH_PX,
  chromePx: QUALIFIER_CHIP_CHROME_PX,
};

export const DS_CHIP_FIT_GEOMETRY: ChipFitGeometry = {
  charWidthPx: 7,
  chromePx: 38,
};

export function estimateChipPlusOverflowWidthPx(
  label: string,
  geometry: ChipFitGeometry = TONE_BADGE_FIT_GEOMETRY
): number {
  return (
    estimateQualifierChipWidthPx(label, geometry) +
    QUALIFIER_CHIP_GAP_PX +
    QUALIFIER_OVERFLOW_CHIP_WIDTH_PX
  );
}

export const UNMEASURED_CHIP_CELL_WIDTH_PX = 0;

export function chipOverflowAriaLabel(
  labels: readonly string[],
  noun?: string
): string {
  if (!noun) {
    return `${labels.length} more: ${labels.join(", ")}`;
  }
  const plural = labels.length === 1 ? noun : `${noun}s`;
  return `${labels.length} more ${plural}: ${labels.join(", ")}`;
}
