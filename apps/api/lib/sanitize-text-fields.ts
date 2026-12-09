import { z } from "zod";
import {
  PostgresJsonDepthExceededError,
  PostgresJsonKeyCollisionError,
  sanitizePostgresJson,
  sanitizePostgresText,
} from "@/lib/agent-sessions-text-sanitizer";
import { isRecord } from "@/lib/type-guards";

export function sanitizeTextFields<Schema extends z.ZodTypeAny>(
  schema: Schema,
  fields: readonly string[]
) {
  return z.preprocess((raw) => {
    if (!isRecord(raw)) {
      return raw;
    }
    const sanitized: Record<string, unknown> = { ...raw };
    for (const field of fields) {
      const value = raw[field];
      if (typeof value === "string") {
        sanitized[field] = sanitizePostgresText(value);
      }
    }
    return sanitized;
  }, schema);
}

export function sanitizedTextFields(
  policy: Record<string, boolean>
): readonly string[] {
  return Object.entries(policy)
    .filter(([, sanitize]) => sanitize)
    .map(([field]) => field);
}

export function sanitizeTextValue<Schema extends z.ZodTypeAny>(schema: Schema) {
  return z.preprocess(
    (raw) => (typeof raw === "string" ? sanitizePostgresText(raw) : raw),
    schema
  );
}

export function sanitizeJsonTree<Schema extends z.ZodTypeAny>(schema: Schema) {
  return z.preprocess((raw, ctx) => {
    try {
      return sanitizePostgresJson(raw, { rejectKeyCollisions: true });
    } catch (error) {
      if (error instanceof PostgresJsonKeyCollisionError) {
        ctx.addIssue({ code: "custom", message: error.message });
        return raw;
      }
      if (error instanceof PostgresJsonDepthExceededError) {
        return raw;
      }
      throw error;
    }
  }, schema);
}
