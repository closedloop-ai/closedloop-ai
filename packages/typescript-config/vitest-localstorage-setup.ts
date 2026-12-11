import { afterEach } from "vitest";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length(): number {
      return store.size;
    },
    clear(): void {
      store.clear();
    },
    getItem(key: string): string | null {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
  };
}

if (globalThis.window !== undefined) {
  const storage = createMemoryStorage();
  for (const target of [globalThis, globalThis.window] as const) {
    Object.defineProperty(target, "localStorage", {
      configurable: true,
      value: storage,
    });
  }
  afterEach(() => {
    storage.clear();
  });
}
