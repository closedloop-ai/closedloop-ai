export function isStaleExpectation<T>(
  current: T,
  requested: T | undefined,
  expected: T | undefined
): boolean {
  if (expected === undefined || current === expected) {
    return false;
  }
  return requested === undefined || current !== requested;
}

export function unguardedGuardMessage(field: string): string {
  const guard = `expected${field[0].toUpperCase()}${field.slice(1)}`;
  return `Send \`${guard}\` only together with \`${field}\``;
}
