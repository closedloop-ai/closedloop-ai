export function klocFromLines(totalLines: number): number | null {
  if (!(Number.isFinite(totalLines) && totalLines > 0)) {
    return null;
  }
  return totalLines / 1000;
}
