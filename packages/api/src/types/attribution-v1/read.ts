import { z } from "zod";
import { UsageKind } from "./constants.ts";
import {
  attributionCount,
  attributionId,
  digest,
  positiveCount,
  protocolVersion,
  recipient,
  utcInstant,
} from "./primitives.ts";

export const ReadFamily = {
  Session: "session",
  ArtifactRows: "artifactRows",
  BranchCloud: "branchCloud",
  BranchLocal: "branchLocal",
  Document: "document",
  DocumentSessions: "documentSessions",
  Issue: "issue",
  Project: "project",
  LinkedCosts: "linkedCosts",
  Reports: "reports",
} as const;
export const ActiveSource = {
  Legacy: "legacy",
  Engine: "engine",
  Mixed: "mixed",
} as const;
export const ReadOrigin = {
  Cloud: "cloud",
  Local: "local",
  CachedCloud: "cachedCloud",
} as const;
export const PriceBasis = {
  Api: "api",
  LegacyEstimate: "legacyEstimate",
  LegacyEvenSplit: "legacyEvenSplit",
  Unpriced: "unpriced",
  Mixed: "mixed",
} as const;
export const PriceCoverage = {
  Complete: "complete",
  Partial: "partial",
  Unavailable: "unavailable",
  MissingRevision: "missingRevision",
  Stale: "stale",
  Undated: "undated",
} as const;

const bounds = { fromInclusive: utcInstant, toExclusive: utcInstant };
const readFilter = z.strictObject({
  sessionIds: z.array(attributionId).min(1).optional(),
  recipientIds: z.array(attributionId).min(1).optional(),
  projectId: attributionId.optional(),
  repo: attributionId.optional(),
});
const queryScope = {
  recipientFamily: z.enum(ReadFamily),
  ...bounds,
};
const scopeByIds = z.strictObject({
  ...queryScope,
  ids: z.array(attributionId).min(1),
});
const scopeByFilter = z.strictObject({ ...queryScope, filter: readFilter });
export const attributionShareReadV1 = z
  .union([
    scopeByIds.extend({
      cursor: attributionId.optional(),
      pageSize: positiveCount,
    }),
    scopeByFilter.extend({
      cursor: attributionId.optional(),
      pageSize: positiveCount,
    }),
  ])
  .refine(
    (value) => Date.parse(value.fromInclusive) < Date.parse(value.toExclusive)
  );
export type AttributionShareReadV1 = z.infer<typeof attributionShareReadV1>;

const EXACT_USD_PATTERN = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

export const money = z.string().regex(EXACT_USD_PATTERN);
const bookedAmount = z.strictObject({
  exactUsd: money,
  bookedMicros: attributionCount,
  displayedCents: attributionCount,
});
const usageAmount = z
  .strictObject({
    units: attributionCount,
    unpricedUnits: attributionCount,
    amount: bookedAmount.nullable(),
    coverage: z.enum(PriceCoverage),
  })
  .refine((value) => value.unpricedUnits <= value.units);
const breakdown = z.strictObject({
  priceClasses: z.array(
    z.strictObject({ priceClass: attributionId, value: usageAmount })
  ),
  usageKinds: z.array(
    z.strictObject({ usageKind: z.enum(UsageKind), value: usageAmount })
  ),
});
const payerSnapshotIdentity = {
  payerSessionId: attributionId,
  generation: attributionCount,
  acceptedGeneration: attributionCount,
  resultDigest: digest,
  priceBasis: z.enum(PriceBasis),
  priceRevision: attributionId.nullable(),
  scopeKey: attributionId,
  ...bounds,
};
export const payerSnapshot = z.object(payerSnapshotIdentity);
export type PayerSnapshot = z.infer<typeof payerSnapshot>;

export const UnrecognizedRecipient = "unrecognizedRecipient";
const readRecipient = z.union([
  recipient,
  z.object({
    kind: z.literal(UnrecognizedRecipient),
    originalKind: attributionId,
    originalId: attributionId.optional(),
  }),
]);
const share = z.object({
  payerSessionId: attributionId,
  activeSource: z.enum([ActiveSource.Engine, ActiveSource.Legacy]),
  recipient: readRecipient,
  total: usageAmount,
  breakdown: breakdown.optional(),
});

export const attributionShareResponseV1 = z.object({
  protocolVersion,
  origin: z.enum(ReadOrigin),
  scope: z.union([scopeByIds, scopeByFilter]),
  activeSource: z.enum(ActiveSource),
  priceBasis: z.enum(PriceBasis),
  priceRevision: attributionId.nullable(),
  snapshots: z.array(payerSnapshot),
  total: usageAmount,
  other: usageAmount,
  pricedUnknown: bookedAmount.nullable(),
  unfamiliarRecipient: usageAmount,
  unknownUnits: attributionCount,
  recordedEventGap: bookedAmount.nullable(),
  shares: z.array(share),
  breakdown: breakdown.optional(),
  nextCursor: attributionId.optional(),
});
export type AttributionShareResponseV1 = z.infer<
  typeof attributionShareResponseV1
>;

export function mayUseCachedApiPrice(
  expected: PayerSnapshot,
  cached: PayerSnapshot,
  authorized: boolean
): boolean {
  return (
    authorized &&
    expected.priceBasis === PriceBasis.Api &&
    expected.priceRevision !== null &&
    Object.keys(payerSnapshotIdentity).every(
      (key) => Reflect.get(expected, key) === Reflect.get(cached, key)
    )
  );
}

export function hasCompleteBreakdown(
  shares: readonly { breakdown?: unknown }[]
): boolean {
  return (
    shares.length > 0 && shares.every((item) => item.breakdown !== undefined)
  );
}
