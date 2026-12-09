import { AsyncLocalStorage } from "node:async_hooks";

const IS_SERVER_RUNTIME = typeof window === "undefined";

type SlotHolder = typeof globalThis & Record<symbol, unknown>;

export type ServerGlobalSlot<T> = {
  set(value: T | null): void;
  read(): T | undefined;
};

export function createServerGlobalSlot<T extends (...args: never[]) => unknown>(
  key: string
): ServerGlobalSlot<T> {
  const slotKey = Symbol.for(key);
  const holder = globalThis as SlotHolder;

  return {
    set(value: T | null): void {
      if (!IS_SERVER_RUNTIME) {
        return;
      }
      if (!value) {
        Reflect.deleteProperty(holder, slotKey);
        return;
      }
      holder[slotKey] = value;
    },

    read(): T | undefined {
      if (!IS_SERVER_RUNTIME) {
        return undefined;
      }
      const value = holder[slotKey];
      return typeof value === "function" ? (value as T) : undefined;
    },
  };
}

export function resolveServerGlobalAsyncLocalStorage<T>(
  key: string
): AsyncLocalStorage<T> {
  const slot = createServerGlobalSlot<() => unknown>(key);
  const registered = slot.read()?.();
  if (isAsyncLocalStorage<T>(registered)) {
    return registered;
  }
  const created = new AsyncLocalStorage<T>();
  slot.set(() => created);
  return created;
}

function isAsyncLocalStorage<T>(value: unknown): value is AsyncLocalStorage<T> {
  const candidate = value as AsyncLocalStorage<T> | undefined;
  return (
    typeof candidate?.run === "function" &&
    typeof candidate?.getStore === "function"
  );
}
