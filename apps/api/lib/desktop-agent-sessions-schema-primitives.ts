import {
  isDefinitionHash,
  MAX_SESSION_DEFINITION_WRITE_HASHES,
} from "@repo/api/src/types/session-definition-writes";
import {
  isSessionOwnerBasis,
  SessionOwnerBasis,
} from "@repo/api/src/types/session-owner-basis";
import { TRACE_DURATION_MAX_CHARS } from "@repo/api/src/utils/trace-duration";
import { SESSION_TRACE_SOURCE_LIMITS } from "@repo/lib/session-trace/derivation";
import { z } from "zod";
import { protoSafeJsonObjectSchema } from "./json-schema";

export const isoDateSchema = z
  .string()
  .transform((value) => value.trim())
  .refine(
    (value) => value.length > 0 && Number.isFinite(Date.parse(value)),
    "invalid_date"
  );

export const syncedSessionCreatedAtSchema = z.string().trim().optional();

export const nullableTrimmedStringSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value == null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

export const optionalPreservedTrimmedStringSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

export const boundedDurationStringSchema = z
  .union([z.string().max(TRACE_DURATION_MAX_CHARS), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

export const optionalJsonObjectSchema = z
  .unknown()
  .pipe(protoSafeJsonObjectSchema)
  .nullable()
  .optional()
  .transform((value) => value ?? null);

export const BILLING_MODE_MAX_CHARS = 64;

export const truncatedBillingModeSchema = z
  .string()
  .trim()
  .min(1)
  .nullish()
  .transform((value) =>
    value == null ? value : value.slice(0, BILLING_MODE_MAX_CHARS)
  );

function isResolvableTimeZone(value: string): boolean {
  try {
    return (
      Intl.DateTimeFormat("en-CA", { timeZone: value }).resolvedOptions()
        .timeZone.length > 0
    );
  } catch {
    return false;
  }
}

export const truncatedMarkerLabelSchema = z
  .string()
  .trim()
  .min(1)
  .transform((value) =>
    value.slice(0, SESSION_TRACE_SOURCE_LIMITS.markerLabel)
  );

export const ianaTimeZoneSchema = z
  .string()
  .min(1)
  .nullish()
  .transform((value) => {
    if (value == null) {
      return value;
    }
    const trimmed = value.trim();
    return isResolvableTimeZone(trimmed) ? trimmed : null;
  });

export const syncedSessionOwnerBasisSchema = z.preprocess(
  (value) => (isSessionOwnerBasis(value) ? value : undefined),
  z.enum(SessionOwnerBasis).optional()
);

export const syncedSessionDefinitionWriteHashesSchema = z.preprocess(
  (value) => {
    if (!Array.isArray(value) || value.length === 0) {
      return;
    }
    return value.map((entry) => (typeof entry === "string" ? entry : ""));
  },
  z.array(z.string()).optional()
);

export const syncedSessionDefinitionWriteTimesSchema = z.preprocess((value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return;
  }
  const entries = Object.entries(value)
    .filter(
      ([hash, writtenAt]) =>
        isDefinitionHash(hash) && typeof writtenAt === "string"
    )
    .slice(0, MAX_SESSION_DEFINITION_WRITE_HASHES);
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}, z.record(z.string(), z.string()).optional());
