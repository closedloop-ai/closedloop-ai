import { z } from "zod";

export const LogLevel = {
  Debug: "debug",
  Info: "info",
  Warn: "warn",
  Error: "error",
} as const;

export type LogLevel = (typeof LogLevel)[keyof typeof LogLevel];

export const logMinLevelSchema = z.enum(LogLevel);

export const logSampleRateSchema = z
  .string()
  .trim()
  .min(1)
  .transform(Number)
  .pipe(z.number().min(0).max(1));

export const LOG_SAMPLE_RATE_KEY = "logSampleRate";
