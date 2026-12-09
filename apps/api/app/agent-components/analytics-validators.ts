import { MAX_VERSION_USAGE_ENTRIES } from "@repo/api/src/types/agent-component-version-usage";
import { z } from "zod";
import { repeatedQueryArray } from "@/lib/repeated-query-array";
import { decodeTokenTrendCursor } from "./token-trend-cursor";

const isoDateString = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !Number.isNaN(new Date(value).getTime()), {
    message: "must be a valid ISO date or datetime string",
  });

const tokenTrendCursorParam = z
  .string()
  .trim()
  .min(1)
  .transform((value, ctx) => {
    const cursor = decodeTokenTrendCursor(value);
    if (cursor) {
      return cursor;
    }
    ctx.addIssue({
      code: "custom",
      message: "must be a nextCursor returned by this endpoint",
    });
    return z.NEVER;
  });

export const tokenTrendQuerySchema = z.object({
  userId: z.string().trim().min(1).optional(),
  since: isoDateString.optional(),
  until: isoDateString.optional(),
  cursor: tokenTrendCursorParam.optional(),
});

export type TokenTrendQueryParams = z.infer<typeof tokenTrendQuerySchema>;

export const DEFAULT_TOKEN_TREND_LOOKBACK_DAYS = 90;

export const MAX_TOKEN_TREND_USAGE_ROWS = 20_000;

export const ANALYTICS_LIMIT_MAX = 200;
export const ANALYTICS_LIMIT_DEFAULT = 50;

const analyticsLimit = z.coerce
  .number()
  .int()
  .positive()
  .max(ANALYTICS_LIMIT_MAX)
  .default(ANALYTICS_LIMIT_DEFAULT);

export const rankingQuerySchema = z.object({
  kind: z.string().trim().min(1).optional(),
  limit: analyticsLimit,
});

export const versionUsageQuerySchema = z.object({
  version: repeatedQueryArray(
    z
      .string()
      .trim()
      .regex(/^[0-9a-f]{8,128}$/, {
        message: "must be a lowercase-hex content hash",
      }),
    MAX_VERSION_USAGE_ENTRIES
  ).default([]),
});

export type VersionUsageQueryParams = z.infer<typeof versionUsageQuerySchema>;
