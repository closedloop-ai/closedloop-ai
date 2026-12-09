const TYPE_TAB_CHAR_WIDTH_PX = 6.5;

const TYPE_TAB_CHROME_PX = 48;

const TYPE_TAB_GROUP_CHROME_PX = 6;

const TYPE_TAB_OVERFLOW_CONTROL_PX = 68;

export function resolveVisibleTypeTabCount(
  labels: readonly string[],
  availableWidthPx: number
): number {
  if (labels.length <= 1) {
    return labels.length;
  }
  if (!(Number.isFinite(availableWidthPx) && availableWidthPx > 0)) {
    return labels.length;
  }
  let usedPx = TYPE_TAB_GROUP_CHROME_PX;
  for (const [index, label] of labels.entries()) {
    const tabPx = estimateTypeTabWidthPx(label);
    const isLast = index === labels.length - 1;
    const reservePx = isLast ? 0 : TYPE_TAB_OVERFLOW_CONTROL_PX;
    if (usedPx + tabPx + reservePx > availableWidthPx) {
      return Math.max(1, index);
    }
    usedPx += tabPx;
  }
  return labels.length;
}

export function estimateTypeTabWidthPx(label: string): number {
  return label.length * TYPE_TAB_CHAR_WIDTH_PX + TYPE_TAB_CHROME_PX;
}

export function partitionTypeTabs<T>(
  items: readonly T[],
  visibleCount: number,
  isActive: (item: T) => boolean
): { visible: T[]; overflow: T[] } {
  const cappedCount = Math.max(0, Math.min(visibleCount, items.length));
  const visible = items.slice(0, cappedCount);
  const overflow = items.slice(cappedCount);
  const activeOverflowIndex = overflow.findIndex(isActive);
  if (activeOverflowIndex === -1 || visible.length === 0) {
    return { visible, overflow };
  }
  const [activeItem] = overflow.splice(activeOverflowIndex, 1);
  const displaced = visible.pop();
  if (activeItem !== undefined) {
    visible.push(activeItem);
  }
  if (displaced !== undefined) {
    overflow.unshift(displaced);
  }
  return { visible, overflow };
}

function estimatePinnedStripWidthPx(
  visibleLabels: readonly string[],
  hasOverflow: boolean
): number {
  const tabsPx = visibleLabels.reduce(
    (total, label) => total + estimateTypeTabWidthPx(label),
    0
  );
  return (
    TYPE_TAB_GROUP_CHROME_PX +
    tabsPx +
    (hasOverflow ? TYPE_TAB_OVERFLOW_CONTROL_PX : 0)
  );
}

export function fitTypeTabs<T>(
  items: readonly T[],
  availableWidthPx: number,
  isActive: (item: T) => boolean,
  labelOf: (item: T) => string
): { visible: T[]; overflow: T[] } {
  const initialCount = resolveVisibleTypeTabCount(
    items.map(labelOf),
    availableWidthPx
  );
  const measured = Number.isFinite(availableWidthPx) && availableWidthPx > 0;
  let count = initialCount;
  let split = partitionTypeTabs(items, count, isActive);
  while (measured && count > 1) {
    const neededPx = estimatePinnedStripWidthPx(
      split.visible.map(labelOf),
      split.overflow.length > 0
    );
    if (neededPx <= availableWidthPx) {
      break;
    }
    count -= 1;
    split = partitionTypeTabs(items, count, isActive);
  }
  return split;
}
