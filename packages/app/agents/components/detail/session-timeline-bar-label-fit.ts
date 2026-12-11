const BAR_LABEL_FONT_SIZE_PX = 9.5;

const BAR_LABEL_CHAR_ADVANCE_EM = 0.62;

const BAR_LABEL_MIN_GUTTER_PX = 4;

const BAR_LABEL_RAIL_GAP_PX = 2;

export function estimateBarLabelWidthPx(label: string): number {
  return label.length * BAR_LABEL_FONT_SIZE_PX * BAR_LABEL_CHAR_ADVANCE_EM;
}

function railPitchPx(railWidth: number, cellCount: number): number {
  return (railWidth + BAR_LABEL_RAIL_GAP_PX) / cellCount;
}

function cellCentrePx(index: number, pitch: number): number {
  return index * pitch + (pitch - BAR_LABEL_RAIL_GAP_PX) / 2;
}

export function barLabelsFit({
  labels,
  railWidth,
}: Readonly<{
  labels: readonly (string | null)[];
  railWidth: number;
}>): boolean {
  if (!(Number.isFinite(railWidth) && railWidth > 0) || labels.length === 0) {
    return false;
  }
  const pitch = railPitchPx(railWidth, labels.length);
  let previousIndex = -1;
  let previousWidth = 0;
  for (const [index, label] of labels.entries()) {
    if (label == null || label.length === 0) {
      continue;
    }
    const width = estimateBarLabelWidthPx(label);
    const centre = cellCentrePx(index, pitch);
    if (width / 2 > Math.min(centre, railWidth - centre)) {
      return false;
    }
    if (previousIndex >= 0) {
      const available = (index - previousIndex) * pitch;
      const needed = (previousWidth + width) / 2 + BAR_LABEL_MIN_GUTTER_PX;
      if (needed > available) {
        return false;
      }
    }
    previousIndex = index;
    previousWidth = width;
  }
  return true;
}

export function fitBucketBarLabels({
  labels,
  peakIndex = null,
  railWidth,
}: Readonly<{
  labels: readonly (string | null)[];
  peakIndex?: number | null;
  railWidth: number;
}>): (string | null)[] {
  if (barLabelsFit({ labels, railWidth })) {
    return [...labels];
  }
  if (peakIndex != null && labels[peakIndex] != null) {
    const peakOnly = labels.map((label, index) =>
      index === peakIndex ? label : null
    );
    if (barLabelsFit({ labels: peakOnly, railWidth })) {
      return peakOnly;
    }
  }
  return labels.map(() => null);
}
