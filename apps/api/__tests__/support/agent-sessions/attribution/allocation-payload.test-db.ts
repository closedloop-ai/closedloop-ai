import type { Result } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import type {
  Allocation,
  PricedAllocation,
  ReconciliationFailure,
  UsageObservation,
  UsageProof,
} from "@repo/lib/allocation/allocation-contract";
import { allocationSqlPayload } from "@repo/lib/allocation/allocation-payload";
import {
  type AllocationPriceEvent,
  type AllocationSqlInput,
  type AllocationSqlOutput,
  allocationSqlRowSchema,
} from "@repo/lib/allocation/allocation-sql-types";
import { assembleAllocation } from "@repo/lib/allocation/assemble-allocation";
import { ALLOCATION_DAYS_STATEMENT } from "@repo/lib/allocation/sql/days";
import { ALLOCATION_STATEMENT } from "@repo/lib/allocation/sql/statement";
import { z } from "zod";
import {
  type AllocationDayShare,
  dayShareOf,
} from "@/app/agent-sessions/service/attribution/session-allocation-buckets";

export async function runAllocationSql(
  input: AllocationSqlInput
): Promise<Result<AllocationSqlOutput, ReconciliationFailure>> {
  const payload = JSON.stringify(allocationSqlPayload(input));
  const rows = await withDb((db) =>
    db.$queryRawUnsafe<unknown[]>(ALLOCATION_STATEMENT, payload)
  );
  return assembleAllocation(allocationSqlRowSchema.array().parse(rows));
}

export type AllocationDayInput = {
  units: readonly UsageObservation[];
  proofs: readonly UsageProof[];
  allocation: Allocation;
  priced: PricedAllocation | null;
  priceEvents: readonly AllocationPriceEvent[];
  unpricedPriceKeys: ReadonlySet<string>;
};

const dayRowSchema = z.object({
  recipientKey: z.string(),
  day: z.string(),
  provenTokens: z.string(),
  estimatedTokens: z.string(),
  provenMicros: z.string().nullable(),
  estimatedMicros: z.string().nullable(),
});

export async function allocationDayShares(
  input: AllocationDayInput
): Promise<AllocationDayShare[]> {
  const payload = JSON.stringify(dayPayload(input));
  const rows = await withDb((db) =>
    db.$queryRawUnsafe<unknown[]>(ALLOCATION_DAYS_STATEMENT, payload)
  );
  return dayRowSchema.array().parse(rows).map(dayShareOf);
}

function dayPayload(input: AllocationDayInput) {
  return {
    units: input.units,
    proofs: input.proofs,
    priced: input.priced !== null,
    unpricedPriceKeys: [...input.unpricedPriceKeys],
    priceEvents: input.priceEvents,
    recipients: input.allocation.recipients.map((share) => share.recipientKey),
    shares: input.allocation.buckets.flatMap((bucket) =>
      bucket.shares.map((share) => ({
        recipientKey: share.recipientKey,
        priceKey: bucket.priceKey,
        category: bucket.category,
        provenTokens: share.provenTokens,
        estimatedTokens: share.estimatedTokens,
      }))
    ),
    priceShares: (input.priced?.buckets ?? []).flatMap((bucket) =>
      bucket.shares.map((share) => ({
        recipientKey: share.recipientKey,
        priceKey: bucket.priceKey,
        provenMicros: share.provenMicros,
        estimatedMicros: share.estimatedMicros,
      }))
    ),
  };
}
