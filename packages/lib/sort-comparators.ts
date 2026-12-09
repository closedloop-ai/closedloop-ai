export function compareNullableNumber(
  a: number | null,
  b: number | null,
  direction: "asc" | "desc"
): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  const sign = direction === "asc" ? 1 : -1;
  return sign * (a - b);
}
