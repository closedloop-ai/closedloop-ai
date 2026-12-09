export function earliestTimestamp(
  left: string | null | undefined,
  right: string | null | undefined
): string | null {
  if (!left) {
    return right ?? null;
  }
  if (!right) {
    return left;
  }
  return Date.parse(left) <= Date.parse(right) ? left : right;
}

export function latestTimestamp(
  left: string | null | undefined,
  right: string | null | undefined
): string | null {
  if (!left) {
    return right ?? null;
  }
  if (!right) {
    return left;
  }
  return Date.parse(left) >= Date.parse(right) ? left : right;
}
