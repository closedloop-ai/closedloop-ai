import {
  SessionTraceCorrectionSourceKind,
  SessionTracePhaseSourceType,
  SessionTraceThrottleSourceType,
} from "@repo/api/src/types/agent-session";
import { z } from "zod";
import {
  isoDateSchema,
  truncatedMarkerLabelSchema,
} from "./desktop-agent-sessions-schema-primitives";

export const sessionSpanSchema = z.object({
  first: z.string().trim().min(1),
  last: z.string().trim().min(1),
  startMs: z.number().finite().optional(),
  endMs: z.number().finite().optional(),
});

export const sessionMarkerSchema = z.object({
  kind: z.enum(["commit", "pr", "fail", "frust", "prompt"]),
  x: z.number().finite().min(0).max(100),
  t: z.string().trim().min(1),
  label: truncatedMarkerLabelSchema,
  tl: z.number().int().nonnegative(),
  illustrative: z.boolean().optional(),
});

export const sessionThrottleSchema = z.object({
  x0: z.number().finite().min(0).max(100),
  t0: z.string().trim().min(1),
  t1: z.string().trim().min(1),
  durMin: z.number().finite().nonnegative(),
  tl: z.number().int().nonnegative(),
});

export const sessionTracePhaseSourceSchema = z.object({
  sourceType: z.enum(SessionTracePhaseSourceType),
  phaseKey: z.string().trim().min(1),
  label: z.string().trim().nullish(),
  startedAt: isoDateSchema,
  endedAt: isoDateSchema.nullish(),
});

export const sessionTraceThrottleSourceSchema = z.object({
  sourceType: z.enum(SessionTraceThrottleSourceType),
  provider: z.string().trim().min(1),
  observedAt: isoDateSchema,
  limitKind: z.string().trim().nullish(),
  statusCode: z.number().int().min(100).max(599).nullish(),
  errorCode: z.string().trim().nullish(),
  resetAt: isoDateSchema.nullish(),
  retryAfterSeconds: z.number().finite().nonnegative().nullish(),
});

export const sessionTraceCorrectionSourceSchema = z.object({
  kind: z.enum(SessionTraceCorrectionSourceKind),
  observedAt: isoDateSchema,
  label: z.string().trim().nullish(),
  sourceType: z.string().trim().nullish(),
});

export const sessionPhaseSchema = z.object({
  key: z.string().trim().min(1),
  label: z.string().trim().min(1),
  dur: z.string().trim().min(1),
  cost: z.string().trim().min(1),
  cOut: z.number().finite().nonnegative(),
  cCache: z.number().finite().nonnegative(),
  cIn: z.number().finite().nonnegative(),
});

export const phaseLoopbackSchema = z.object({
  from: z.string().trim().min(1),
  to: z.string().trim().min(1),
  label: z.string().trim().min(1),
  depth: z.number().finite().nonnegative(),
});
