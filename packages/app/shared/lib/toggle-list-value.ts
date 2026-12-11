export function toggleListValue<T extends string>(
  values: readonly T[],
  value: T
): T[] {
  return values.includes(value)
    ? values.filter((candidate) => candidate !== value)
    : [...values, value];
}
