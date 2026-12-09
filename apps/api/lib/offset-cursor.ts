export function nextOffsetCursor(
  nextOffset: number,
  total: number,
  maxOffset: number
): string | null {
  if (nextOffset >= total || nextOffset > maxOffset) {
    return null;
  }
  return String(nextOffset);
}
