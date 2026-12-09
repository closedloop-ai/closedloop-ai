import { isRecord } from "@repo/lib/harness/type-guards";

export function booleanOrFallback(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function stringMembersOrEmpty(
  value: unknown,
  fallback: string[]
): string[] {
  if (!Array.isArray(value)) {
    return fallback;
  }
  return value.filter((member): member is string => typeof member === "string");
}

export function booleanRecordOrFallback<T extends Record<string, boolean>>(
  value: unknown,
  fallback: T
): T {
  if (!isRecord(value)) {
    return fallback;
  }
  const everyValueIsBoolean = Object.keys(value).every(
    (key) => typeof value[key] === "boolean"
  );
  return everyValueIsBoolean ? (value as T) : fallback;
}

export function stringUnionOrFallback<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T
): T {
  return typeof value === "string" &&
    (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}
