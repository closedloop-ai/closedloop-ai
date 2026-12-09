import { z } from "zod";
import { isBelowPgTimestampFloor } from "./pg-timestamp-floor.ts";

export const TimestampRejection = {
  InvalidDate: "invalid_date",
  BelowTimestampFloor: "date_below_timestamp_floor",
} as const;
export type TimestampRejection =
  (typeof TimestampRejection)[keyof typeof TimestampRejection];

export const syncTimestampSchema = z
  .string()
  .transform((value) => value.trim())
  .refine(
    (value) => value.length > 0 && Number.isFinite(Date.parse(value)),
    TimestampRejection.InvalidDate
  );

export const storableSyncTimestampSchema = syncTimestampSchema.transform(
  (value) => (isBelowPgTimestampFloor(Date.parse(value)) ? undefined : value)
);

export const parsableTimestampSchema = z
  .string()
  .refine(
    (value) => Number.isFinite(Date.parse(value)),
    TimestampRejection.InvalidDate
  );

export const pgRangedTimestampSchema = parsableTimestampSchema.refine(
  (value) => !isBelowPgTimestampFloor(Date.parse(value)),
  TimestampRejection.BelowTimestampFloor
);
