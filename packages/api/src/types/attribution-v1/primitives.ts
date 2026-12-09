import { z } from "zod";
import {
  ATTRIBUTION_PROTOCOL_VERSION,
  RecipientKind,
  TimeSource,
  UnitKind,
} from "./constants.ts";

const LOWERCASE_SHA256 = /^[0-9a-f]{64}$/;

export const attributionId = z.string().min(1);
export const attributionCount = z.int().nonnegative();
export const positiveCount = attributionCount.min(1);
export const utcInstant = z.iso.datetime();
export const protocolVersion = z.literal(ATTRIBUTION_PROTOCOL_VERSION);
export const digest = z.string().regex(LOWERCASE_SHA256);
export const stamp = z.strictObject({
  modelVersion: attributionCount,
  switchSet: attributionId,
});

export const recipient = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal(RecipientKind.Document),
    id: attributionId,
  }),
  z.strictObject({ kind: z.literal(RecipientKind.Issue), id: attributionId }),
  z.strictObject({
    kind: z.literal(RecipientKind.Branch),
    id: attributionId,
    repo: attributionId,
  }),
  z.strictObject({ kind: z.literal(RecipientKind.Other) }),
  z.strictObject({ kind: z.literal(RecipientKind.Unknown) }),
]);
export type Recipient = z.infer<typeof recipient>;

export function recipientKey(value: Recipient): string {
  return JSON.stringify([
    value.kind,
    "repo" in value ? value.repo : null,
    "id" in value ? value.id : null,
  ]);
}

export const priceKey = z.strictObject({
  model: attributionId,
  pricingTier: attributionId,
  serviceTier: attributionId.optional(),
  unitKind: z.enum(UnitKind),
});
export const dateBucket = z.union([
  z.strictObject({ day: z.iso.date() }),
  z.strictObject({ day: z.null(), reason: z.literal(TimeSource.Unknown) }),
]);
export const requestTime = z.union([
  z.strictObject({
    effectiveAt: utcInstant,
    timeSource: z.enum([
      TimeSource.Request,
      TimeSource.EarlierRecord,
      TimeSource.LaterRecord,
      TimeSource.SessionStart,
    ]),
  }),
  z.strictObject({
    effectiveAt: z.null(),
    timeSource: z.literal(TimeSource.Unknown),
    reason: z.literal(TimeSource.Unknown),
  }),
]);
