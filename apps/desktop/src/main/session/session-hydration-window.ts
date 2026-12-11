export const SESSION_HYDRATION_WINDOW = 5000;

export function* sessionHydrationWindows(
  ids: readonly string[],
  windowSize: number = SESSION_HYDRATION_WINDOW
): Generator<string[]> {
  const size = Number.isFinite(windowSize)
    ? Math.max(1, Math.floor(windowSize))
    : SESSION_HYDRATION_WINDOW;
  for (let start = 0; start < ids.length; start += size) {
    yield ids.slice(start, start + size);
  }
}

export type OrderedPageIdWindow<TKey> = {
  merge: (candidates: readonly { id: string; key: TKey }[]) => void;
  pageIds: (offset: number, limit: number) => string[];
};

export function createOrderedPageIdWindow<TKey>(
  capacity: number,
  compare: ((a: TKey, b: TKey) => number) | null
): OrderedPageIdWindow<TKey> {
  const bound = Number.isFinite(capacity)
    ? Math.max(1, Math.floor(capacity))
    : 1;
  let entries: { id: string; key: TKey; position: number }[] = [];
  let resolvedPosition = 0;
  return {
    merge: (candidates) => {
      for (const candidate of candidates) {
        entries.push({ ...candidate, position: resolvedPosition });
        resolvedPosition += 1;
      }
      if (compare) {
        entries.sort((a, b) => {
          const byKey = compare(a.key, b.key);
          return byKey === 0 ? a.position - b.position : byKey;
        });
      }
      if (entries.length > bound) {
        entries = entries.slice(0, bound);
      }
    },
    pageIds: (offset, limit) =>
      entries.slice(offset, offset + limit).map((entry) => entry.id),
  };
}
