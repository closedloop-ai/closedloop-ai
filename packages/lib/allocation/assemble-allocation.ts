import { UsageAssociationMethod } from "@repo/api/src/types/attribution-evidence";
import { Result } from "@repo/api/src/types/result";
import { z } from "zod";
import {
  type Allocation,
  type PricedAllocation,
  type PricedBucket,
  type PricedShare,
  type ReconciliationFailure,
  ReconciliationFailureKind,
  UnprovenUsageReason,
} from "./allocation-contract";
import type {
  AllocationSqlOutput,
  AllocationSqlRow,
} from "./allocation-sql-types";

const failureKind = z.enum(Object.values(ReconciliationFailureKind));
const proofMethod = z.enum(Object.values(UsageAssociationMethod));
const unprovenReason = z.enum(Object.values(UnprovenUsageReason));

export function assembleAllocation(
  rows: readonly AllocationSqlRow[],
  options: { includeRecipientPricingCoverage?: boolean } = {}
): Result<AllocationSqlOutput, ReconciliationFailure> {
  const error =
    rows.find((row) => row.part === "error") ??
    rows.find((row) => row.part === "price_error");
  if (error) {
    return Result.err(failureOf(error));
  }
  const of = (part: AllocationSqlRow["part"]) =>
    rows.filter((row) => row.part === part);
  const summary = of("total")[0];
  const totalMicros = summary?.a == null ? null : Number(summary.a);
  const priced = totalMicros !== null;
  const buckets = of("bucket").map((bucket) => ({
    row: bucket,
    shares: of("share").filter(
      (share) =>
        share.priceKey === bucket.priceKey && share.category === bucket.category
    ),
  }));
  const priceShares = of("price_share");
  const recipientPricingCoverage = new Map(
    of("recipient_price_coverage").map((row) => [row.recipientKey, row.a])
  );
  const allocation: Allocation = {
    totalTokens: amount(summary?.b ?? null),
    unattributedTokens: amount(summary?.c ?? null),
    buckets: buckets.map(({ row, shares }) => ({
      priceKey: row.priceKey ?? "",
      category: row.category ?? "",
      totalTokens: amount(row.a),
      unattributedTokens: amount(row.b),
      shares: shares.map((share) => ({
        recipientKey: share.recipientKey ?? "",
        provenTokens: amount(share.a),
        estimatedTokens: amount(share.b),
      })),
    })),
    recipients: of("recipient").map((row) => ({
      recipientKey: row.recipientKey ?? "",
      provenTokens: amount(row.a),
      estimatedTokens: amount(row.b),
      ...(options.includeRecipientPricingCoverage &&
      recipientPricingCoverage.has(row.recipientKey)
        ? {
            unpricedProvenTokens: amount(
              recipientPricingCoverage.get(row.recipientKey) ?? null
            ),
          }
        : {}),
    })),
  };
  return Result.ok({
    allocation,
    priced: priced
      ? pricedAllocation(
          totalMicros,
          of("price_bucket"),
          priceShares,
          of("recipient"),
          summary
        )
      : null,
    totalMicros,
    proofs: of("proof").map((row) => ({
      sourceKey: row.sourceKey ?? "",
      recipientKey: row.recipientKey ?? "",
      tokens: amount(row.a),
      method: proofMethod.parse(row.detail),
    })),
    unproven: of("unproven").map((row) => ({
      sourceKey: row.sourceKey ?? "",
      reason: unprovenReason.parse(row.detail),
    })),
  });
}

function pricedAllocation(
  totalMicros: number,
  priceBuckets: readonly AllocationSqlRow[],
  priceShares: readonly AllocationSqlRow[],
  recipients: readonly AllocationSqlRow[],
  summary: AllocationSqlRow | undefined
): PricedAllocation {
  const pricedBuckets: PricedBucket[] = priceBuckets.map((row) => ({
    priceKey: row.priceKey ?? "",
    unattributedMicros: amount(row.a),
    shares: priceShares
      .filter((share) => share.priceKey === row.priceKey)
      .map(pricedShare),
  }));
  return {
    totalMicros,
    unattributedMicros: amount(summary?.d ?? null),
    buckets: pricedBuckets,
    recipients: recipients.map(recipientMicros),
  };
}

function pricedShare(row: AllocationSqlRow): PricedShare {
  return {
    recipientKey: row.recipientKey ?? "",
    provenMicros: amount(row.a),
    estimatedMicros: amount(row.b),
  };
}

function recipientMicros(row: AllocationSqlRow): PricedShare {
  return {
    recipientKey: row.recipientKey ?? "",
    provenMicros: amount(row.c),
    estimatedMicros: amount(row.d),
  };
}

function failureOf(row: AllocationSqlRow): ReconciliationFailure {
  return {
    kind: failureKind.parse(row.detail),
    ...(row.sourceKey === null ? {} : { sourceKey: row.sourceKey }),
    ...(row.recipientKey === null ? {} : { recipientKey: row.recipientKey }),
    ...(row.priceKey === null ? {} : { priceKey: row.priceKey }),
    ...(row.category === null ? {} : { category: row.category }),
  };
}

function amount(value: string | null): number {
  return Number(value ?? 0);
}
