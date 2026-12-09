import { largestRemainderAllocate } from "@repo/app/shared/lib/largest-remainder";

export function largestRemainderPercents(
  values: readonly number[],
  total: number
): number[] {
  if (total <= 0) {
    return values.map(() => 0);
  }
  const raw = values.map((value) => (value / total) * 100);
  return largestRemainderAllocate(
    raw,
    Math.round(raw.reduce((sum, share) => sum + share, 0))
  );
}
