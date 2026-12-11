export function getTraceOccurrenceKey(
  baseKey: string,
  keyCounts: Map<string, number>
): string {
  const occurrence = keyCounts.get(baseKey) ?? 0;
  keyCounts.set(baseKey, occurrence + 1);
  return `${baseKey}-${occurrence}`;
}
