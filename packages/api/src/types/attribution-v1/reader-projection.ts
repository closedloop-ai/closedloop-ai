import { z } from "zod";
import {
  AttributionTier,
  Collection,
  RecipientKind,
  UnitKind,
  UsageKind,
} from "./constants.ts";
import {
  attributionCount,
  attributionId,
  priceKey,
  recipient,
} from "./primitives.ts";
import {
  allocation,
  Basis,
  KnownAllocationReason,
  measured,
  resultRow,
} from "./result.ts";

const inspectedRow = z.object({
  collection: attributionId,
  ordinal: attributionCount,
  payload: z.unknown(),
});
const looseRecipient = z.object({
  kind: attributionId,
  id: attributionId.optional(),
  repo: attributionId.optional(),
});
const loosePriceKey = z.object({ ...priceKey.shape, unitKind: attributionId });
const looseMeasured = z.object({ ...measured, priceKey: loosePriceKey });
const looseCell = z.object({
  usageKind: attributionId,
  units: attributionCount,
  measuredSummary: attributionCount.optional(),
  measuredInjected: attributionCount.optional(),
  measuredRebuilds: attributionCount.optional(),
});
const looseAllocation = z.object({
  ...allocation.shape,
  ...looseMeasured.shape,
  recipient: looseRecipient,
  tier: attributionId,
  usageBreakdown: z.array(looseCell).optional(),
});
const looseEvidence = z.object({
  ordinal: attributionCount,
  basis: attributionId,
  recipient: looseRecipient,
});

export function projectAttributionRow(input: unknown) {
  const known = resultRow.safeParse(input);
  if (known.success) {
    return known.data;
  }
  const { collection, ordinal, payload } = inspectedRow.parse(input);
  switch (collection) {
    case Collection.Allocations: {
      const fields = looseAllocation.parse(payload);
      return {
        collection,
        ordinal,
        payload: {
          ...fields,
          recipient: projectRecipient(fields.recipient),
          tier:
            z.enum(AttributionTier).safeParse(fields.tier).data ??
            AttributionTier.Unknown,
          usageBreakdown: fields.usageBreakdown?.map((cell) => ({
            ...cell,
            usageKind:
              z.enum(UsageKind).safeParse(cell.usageKind).data ??
              UsageKind.Unknown,
          })),
          knownUnit: z.enum(UnitKind).safeParse(fields.priceKey.unitKind)
            .success,
        },
      };
    }
    case Collection.DailyTotals:
    case Collection.Overhead: {
      const fields = looseMeasured.parse(payload);
      return {
        collection,
        ordinal,
        payload: {
          ...fields,
          knownUnit: z.enum(UnitKind).safeParse(fields.priceKey.unitKind)
            .success,
        },
      };
    }
    case Collection.Evidence: {
      const fields = looseEvidence.parse(payload);
      return {
        collection,
        ordinal,
        payload: {
          ...fields,
          recipient: projectRecipient(fields.recipient),
          basis: z.enum(Basis).safeParse(fields.basis).data ?? Basis.Unknown,
        },
      };
    }
    default:
      return undefined;
  }
}

const knownReasonCodes = new Set<string>(Object.values(KnownAllocationReason));

export function projectAllocationReason(
  reason: string,
  knownReasons: ReadonlySet<string> = knownReasonCodes
): string | undefined {
  return knownReasons.has(reason) ? reason : undefined;
}

function projectRecipient(value: z.infer<typeof looseRecipient>) {
  const parsed = recipient.safeParse(
    Object.fromEntries(
      Object.entries(value).filter(([, field]) => field !== undefined)
    )
  );
  if (parsed.success) {
    return parsed.data;
  }
  if (z.enum(RecipientKind).safeParse(value.kind).success) {
    throw new SyntaxError("Invalid known recipient identity");
  }
  return {
    kind: "unrecognizedRecipient",
    originalKind: value.kind,
    originalId: value.id,
  } as const;
}
