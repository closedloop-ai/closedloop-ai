import { z } from "zod";
import type {
  Allocation,
  AssociationSegment,
  PricedAllocation,
  QualifyingOperation,
  UnprovenUsage,
  UsageObservation,
  UsageProof,
} from "./allocation-contract";

export type AllocationPriceEvent = {
  priceKey: string;
  cost: string | null;
};

export type AllocationSqlInput = {
  units: readonly UsageObservation[];
  segments: readonly AssociationSegment[];
  operations: readonly QualifyingOperation[];
  workItemRecipients: ReadonlyMap<string, string>;
  recipients: readonly string[];
  pricing: { events: readonly AllocationPriceEvent[] } | null;
};

export type AllocationSqlOutput = {
  allocation: Allocation;
  priced: PricedAllocation | null;
  totalMicros: number | null;
  proofs: UsageProof[];
  unproven: UnprovenUsage[];
};

const numeric = z.string().nullable();

export const allocationSqlRowSchema = z.object({
  part: z.enum([
    "coverage",
    "day",
    "error",
    "price_error",
    "bucket",
    "share",
    "price_bucket",
    "price_share",
    "recipient",
    "recipient_price_coverage",
    "proof",
    "unproven",
    "total",
  ]),
  ord: z.coerce.number(),
  detail: z.string().nullable(),
  sourceKey: z.string().nullable(),
  recipientKey: z.string().nullable(),
  priceKey: z.string().nullable(),
  category: z.string().nullable(),
  a: numeric,
  b: numeric,
  c: numeric,
  d: numeric,
});
export type AllocationSqlRow = z.infer<typeof allocationSqlRowSchema>;
