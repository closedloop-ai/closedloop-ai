function coerceRawArg(value: unknown): unknown {
  if (value === undefined || value === null) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    return value;
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (typeof value === "object") {
    return JSON.stringify(value, (_key, nested) =>
      typeof nested === "bigint" ? Number(nested) : nested
    );
  }
  return value;
}

const RAW_UNSAFE_METHODS = new Set(["$executeRawUnsafe", "$queryRawUnsafe"]);

function translateNumberedParams(sql: string): string {
  return sql.replace(/\$(\d+)/g, "?$1");
}

export function wrapRawCoercion<T extends object>(target: T): T {
  return new Proxy(target, {
    get(obj, prop) {
      const original = Reflect.get(obj, prop);
      if (typeof prop === "string" && RAW_UNSAFE_METHODS.has(prop)) {
        return (sql: string, ...args: unknown[]) =>
          (original as (sql: string, ...a: unknown[]) => unknown).call(
            obj,
            translateNumberedParams(sql),
            ...args.map(coerceRawArg)
          );
      }
      if (prop === "$transaction") {
        return (arg: unknown, ...rest: unknown[]) => {
          const run = original as (...a: unknown[]) => unknown;
          if (typeof arg === "function") {
            const callback = arg as (tx: object) => unknown;
            return run.call(
              obj,
              (tx: object) => callback(wrapRawCoercion(tx)),
              ...rest
            );
          }
          return run.call(obj, arg, ...rest);
        };
      }
      if (typeof original === "function") {
        return original.bind(obj);
      }
      return original;
    },
  });
}
export function wrapWriterActivity<T extends object>(
  target: T,
  track: <R>(run: () => R) => R
): T {
  return new Proxy(target, {
    get(obj, prop) {
      const original = Reflect.get(obj, prop);
      if (typeof original === "function") {
        return (...args: unknown[]) =>
          track(() =>
            (original as (...a: unknown[]) => unknown).apply(obj, args)
          );
      }
      if (isPrismaModelDelegate(original)) {
        return wrapWriterActivity(original, track);
      }
      return original;
    },
  });
}

function isPrismaModelDelegate(value: unknown): value is object {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { findMany?: unknown }).findMany === "function"
  );
}
