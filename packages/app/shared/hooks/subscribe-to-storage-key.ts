export function subscribeToStorageKey(
  key: string,
  onEvent: (event: StorageEvent) => void
): () => void {
  if (typeof globalThis.addEventListener !== "function") {
    return () => {};
  }
  const handler = (event: StorageEvent) => {
    if (event.storageArea && event.storageArea !== localStorage) {
      return;
    }
    if (event.key === key || event.key === null) {
      onEvent(event);
    }
  };
  globalThis.addEventListener("storage", handler);
  return () => globalThis.removeEventListener("storage", handler);
}

export function decodeStoredJson<T>(
  raw: string | null,
  parse: (value: unknown) => T | null
): T | null {
  return decodeStoredRecord(raw, parse)?.parsed ?? null;
}

export function readStoredJson<T>(
  key: string,
  parse: (value: unknown) => T | null
): T | null {
  return readStoredRecord(key, parse)?.parsed ?? null;
}

export type StoredRecord<T> = { parsed: T; raw: unknown };

export function decodeStoredRecord<T>(
  raw: string | null,
  parse: (value: unknown) => T | null
): StoredRecord<T> | null {
  if (raw === null || raw === "") {
    return null;
  }
  try {
    const decoded: unknown = JSON.parse(raw);
    const parsed = parse(decoded);
    return parsed === null ? null : { parsed, raw: decoded };
  } catch {
    return null;
  }
}

export function readStoredRecord<T>(
  key: string,
  parse: (value: unknown) => T | null
): StoredRecord<T> | null {
  if (typeof localStorage === "undefined") {
    return null;
  }
  try {
    return decodeStoredRecord(localStorage.getItem(key), parse);
  } catch {
    return null;
  }
}

export function readFallbackStoredRecord<T>(
  primaryKey: string,
  storageKeys: readonly string[],
  parse: (value: unknown) => T | null
): StoredRecord<T> | null {
  if (!isStorageKeyEmpty(primaryKey)) {
    return null;
  }
  for (const storageKey of storageKeys) {
    const saved = readStoredRecord(storageKey, parse);
    if (saved) {
      return saved;
    }
  }
  return null;
}

function isStorageKeyEmpty(key: string): boolean {
  if (typeof localStorage === "undefined") {
    return false;
  }
  try {
    return localStorage.getItem(key) === null;
  } catch {
    return false;
  }
}
