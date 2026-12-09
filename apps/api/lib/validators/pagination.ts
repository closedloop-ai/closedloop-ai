import { z } from "zod";

export const pageBoundValidator = z
  .string()
  .trim()
  .min(1, "must not be blank")
  .pipe(z.coerce.number())
  .optional();

export function clampPageOffset(
  raw: number | undefined,
  maxOffset: number
): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return 0;
  }
  return Math.min(Math.max(0, Math.floor(raw)), maxOffset);
}
