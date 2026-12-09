import type { JsonObject } from "@repo/api/src/types/common";
import type { Prisma } from "@repo/database";
import { z } from "zod";
import { parseProtoSafeJsonObject } from "@/lib/json-schema";

const uuidSchema = z.uuid();

export function parseJsonArray<T>(value: unknown, schema: z.ZodType<T>): T[] {
  return readJsonArray(value, schema).members;
}

export function parseJsonValue<T>(
  value: unknown,
  schema: z.ZodType<T>,
  fallback: T
): T {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : fallback;
}

export function toMetadata(value: unknown): JsonObject | null {
  return parseProtoSafeJsonObject(value) ?? null;
}

export function mergeJsonArrayByKey<T extends Record<string, unknown>>(
  existing: Prisma.JsonValue | null | undefined,
  incoming: readonly T[],
  key: string
): T[] {
  const map = new Map<unknown, T>();
  if (Array.isArray(existing)) {
    for (const item of existing) {
      if (item && typeof item === "object" && key in item) {
        map.set((item as Record<string, unknown>)[key], item as T);
      }
    }
  }
  for (const item of incoming) {
    map.set(item[key], item);
  }
  return [...map.values()];
}

export function roundCost(value: number): number {
  return Number(value.toFixed(6));
}

export function toDate(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  return new Date(value);
}

export function maxDate(...values: (Date | null | undefined)[]): Date | null {
  let best: Date | null = null;
  for (const value of values) {
    if (!value) {
      continue;
    }
    const time = value.getTime();
    if (Number.isNaN(time)) {
      continue;
    }
    if (best === null || time > best.getTime()) {
      best = value;
    }
  }
  return best;
}

export function normalizeNullableString(
  value: string | null | undefined
): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isUuid(value: string | null | undefined): value is string {
  if (!value) {
    return false;
  }
  return uuidSchema.safeParse(value).success;
}

export function parseCompleteJsonArrayOrEmpty<T>(
  value: unknown,
  schema: z.ZodType<T>
): T[] {
  const parsed = z.array(schema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

export function readJsonArray<T>(
  value: unknown,
  schema: z.ZodType<T>
): JsonArrayRead<T> {
  if (value === null || value === undefined) {
    return { members: [] };
  }
  if (!Array.isArray(value)) {
    return {
      members: [],
      incomplete: { reason: JsonArrayIncompleteReason.UnreadableValue },
    };
  }
  const members: T[] = [];
  let unreadableMembers = 0;
  for (const member of value) {
    const parsed = schema.safeParse(member);
    if (parsed.success) {
      members.push(parsed.data);
    } else {
      unreadableMembers += 1;
    }
  }
  if (unreadableMembers === 0) {
    return { members };
  }
  return {
    members,
    incomplete: {
      reason: JsonArrayIncompleteReason.UnreadableMembers,
      unreadableMembers,
    },
  };
}

export const JsonArrayIncompleteReason = {
  UnreadableMembers: "unreadable_members",
  UnreadableValue: "unreadable_value",
} as const;
export type JsonArrayIncompleteReason =
  (typeof JsonArrayIncompleteReason)[keyof typeof JsonArrayIncompleteReason];

export type JsonArrayIncompleteness =
  | {
      readonly reason: typeof JsonArrayIncompleteReason.UnreadableMembers;
      readonly unreadableMembers: number;
    }
  | { readonly reason: typeof JsonArrayIncompleteReason.UnreadableValue };

export type JsonArrayRead<T> = {
  readonly members: T[];
  readonly incomplete?: JsonArrayIncompleteness;
};

export function mergeJsonArrayIncompleteness(
  left: JsonArrayIncompleteness | undefined,
  right: JsonArrayIncompleteness
): JsonArrayIncompleteness {
  if (left === undefined) {
    return right;
  }
  if (
    left.reason === JsonArrayIncompleteReason.UnreadableValue ||
    right.reason === JsonArrayIncompleteReason.UnreadableValue
  ) {
    return { reason: JsonArrayIncompleteReason.UnreadableValue };
  }
  return {
    reason: JsonArrayIncompleteReason.UnreadableMembers,
    unreadableMembers: left.unreadableMembers + right.unreadableMembers,
  };
}
