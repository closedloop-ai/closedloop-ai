import type { JsonObject, JsonValue } from "@repo/api/src/types/common";
import { protoSafeRecord } from "@repo/lib/security/proto-safe-record";
import { z } from "zod";

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ])
);

export const jsonObjectSchema: z.ZodType<JsonObject> = z.record(
  z.string(),
  jsonValueSchema
);

export function parseJsonObject(value: unknown): JsonObject | null {
  const parsed = jsonObjectSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const protoSafeJsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(protoSafeJsonValueSchema),
    protoSafeRecord(z.string(), protoSafeJsonValueSchema),
  ])
);

export const protoSafeJsonObjectSchema: z.ZodType<JsonObject> = protoSafeRecord(
  z.string(),
  protoSafeJsonValueSchema
);

export function parseProtoSafeJsonObject(value: unknown): JsonObject | null {
  const parsed = protoSafeJsonObjectSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
