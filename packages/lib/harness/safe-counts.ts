import { z } from "zod";

export const safeStorageCountSchema = z
  .number()
  .int()
  .nonnegative()
  .refine((value) => Number.isSafeInteger(value), {
    message: "must be a safe integer",
  });

export const safeStorageOrdinalSchema = safeStorageCountSchema.refine(
  (value) => value > 0,
  { message: "must be greater than zero" }
);
