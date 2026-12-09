import { UsageAssociationMethod } from "@repo/api/src/types/attribution-evidence";
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  ReconciliationFailureKind,
  UnprovenUsageReason,
} from "./allocation-contract";
import type { AllocationSqlRow } from "./allocation-sql-types";
import { assembleAllocation } from "./assemble-allocation";

function row(
  part: AllocationSqlRow["part"],
  extra: Partial<AllocationSqlRow> = {}
): AllocationSqlRow {
  return {
    part,
    ord: 0,
    detail: null,
    sourceKey: null,
    recipientKey: null,
    priceKey: null,
    category: null,
    a: null,
    b: null,
    c: null,
    d: null,
    ...extra,
  };
}

function okValue(rows: readonly AllocationSqlRow[]) {
  const result = assembleAllocation(rows);
  if (!result.ok) {
    throw new Error("expected an allocation");
  }
  return result.value;
}

function failure(rows: readonly AllocationSqlRow[]) {
  const result = assembleAllocation(rows);
  if (result.ok) {
    throw new Error("expected a failure");
  }
  return result.error;
}

describe("assembleAllocation", () => {
  it("adds recipient-specific proven price coverage only for requested reads", () => {
    const rows = [
      row("recipient", { recipientKey: "shared", a: "120", b: "900" }),
      row("recipient_price_coverage", { recipientKey: "shared", a: "0" }),
      row("recipient", { recipientKey: "unrelated", a: "800" }),
      row("recipient_price_coverage", { recipientKey: "unrelated", a: "800" }),
    ];
    expect(okValue(rows).allocation.recipients).toEqual([
      { recipientKey: "shared", provenTokens: 120, estimatedTokens: 900 },
      { recipientKey: "unrelated", provenTokens: 800, estimatedTokens: 0 },
    ]);
    const result = assembleAllocation(rows, {
      includeRecipientPricingCoverage: true,
    });
    expect(result.ok && result.value.allocation.recipients).toEqual([
      {
        recipientKey: "shared",
        provenTokens: 120,
        estimatedTokens: 900,
        unpricedProvenTokens: 0,
      },
      {
        recipientKey: "unrelated",
        provenTokens: 800,
        estimatedTokens: 0,
        unpricedProvenTokens: 800,
      },
    ]);
  });

  it("does not invent pricing coverage when a previous statement omitted it", () => {
    const result = assembleAllocation(
      [row("recipient", { recipientKey: "shared", a: "120" })],
      { includeRecipientPricingCoverage: true }
    );
    expect(result.ok && result.value.allocation.recipients).toEqual([
      { recipientKey: "shared", provenTokens: 120, estimatedTokens: 0 },
    ]);
  });

  it("shapes a priced statement, matching shares to their own bucket", () => {
    const output = okValue([
      row("total", { a: "900", b: "100", c: "10", d: "90" }),
      row("bucket", {
        priceKey: "p1",
        category: "input",
        a: "60",
        b: "6",
      }),
      row("bucket", {
        priceKey: "p1",
        category: "output",
        a: "40",
        b: "4",
      }),
      row("share", {
        priceKey: "p1",
        category: "input",
        recipientKey: "r1",
        a: "50",
        b: "4",
      }),
      row("price_bucket", { priceKey: "p1", a: "90" }),
      row("price_share", {
        priceKey: "p1",
        recipientKey: "r1",
        a: "500",
        b: "40",
      }),
      row("price_share", {
        priceKey: "p2",
        recipientKey: "wrong-price",
        a: "1",
      }),
      row("share", {
        priceKey: "p2",
        category: "input",
        recipientKey: "wrong-price",
        a: "1",
      }),
      row("share", {
        priceKey: "p1",
        category: "other",
        recipientKey: "wrong-category",
        a: "1",
      }),
      row("recipient", {
        recipientKey: "r1",
        a: "50",
        b: "4",
        c: "500",
        d: "40",
      }),
      row("proof", {
        sourceKey: "s1",
        recipientKey: "r1",
        a: "50",
        detail: UsageAssociationMethod.RequestReceipt,
      }),
      row("unproven", {
        sourceKey: "s2",
        detail: UnprovenUsageReason.NoQualifyingEvidence,
      }),
    ]);

    expect(output).toEqual({
      allocation: {
        totalTokens: 100,
        unattributedTokens: 10,
        buckets: [
          {
            priceKey: "p1",
            category: "input",
            totalTokens: 60,
            unattributedTokens: 6,
            shares: [
              { recipientKey: "r1", provenTokens: 50, estimatedTokens: 4 },
            ],
          },
          {
            priceKey: "p1",
            category: "output",
            totalTokens: 40,
            unattributedTokens: 4,
            shares: [],
          },
        ],
        recipients: [
          { recipientKey: "r1", provenTokens: 50, estimatedTokens: 4 },
        ],
      },
      priced: {
        totalMicros: 900,
        unattributedMicros: 90,
        buckets: [
          {
            priceKey: "p1",
            unattributedMicros: 90,
            shares: [
              { recipientKey: "r1", provenMicros: 500, estimatedMicros: 40 },
            ],
          },
        ],
        recipients: [
          { recipientKey: "r1", provenMicros: 500, estimatedMicros: 40 },
        ],
      },
      totalMicros: 900,
      proofs: [
        {
          sourceKey: "s1",
          recipientKey: "r1",
          tokens: 50,
          method: UsageAssociationMethod.RequestReceipt,
        },
      ],
      unproven: [
        { sourceKey: "s2", reason: UnprovenUsageReason.NoQualifyingEvidence },
      ],
    });
  });

  it("leaves a total with no micros unpriced and keeps zero micros priced", () => {
    const unpriced = okValue([row("total", { b: "5", c: "1" })]);
    expect(unpriced.priced).toBeNull();
    expect(unpriced.totalMicros).toBeNull();
    expect(unpriced.allocation.totalTokens).toBe(5);
    expect(unpriced.allocation.unattributedTokens).toBe(1);

    const zero = okValue([row("total", { a: "0" })]);
    expect(zero.totalMicros).toBe(0);
    expect(zero.priced).toEqual({
      totalMicros: 0,
      unattributedMicros: 0,
      buckets: [],
      recipients: [],
    });
  });

  it("reads no rows as an empty, unpriced allocation", () => {
    expect(okValue([])).toEqual({
      allocation: {
        totalTokens: 0,
        unattributedTokens: 0,
        buckets: [],
        recipients: [],
      },
      priced: null,
      totalMicros: null,
      proofs: [],
      unproven: [],
    });
  });

  it("fills every null key and amount with an empty string and a true zero", () => {
    const output = okValue([
      row("total", { a: "1" }),
      row("bucket"),
      row("share"),
      row("price_bucket"),
      row("price_share"),
      row("recipient"),
      row("proof", { detail: UsageAssociationMethod.WorkItemRef }),
      row("unproven", { detail: UnprovenUsageReason.MultiTargetRequest }),
    ]);

    const zeroShare = {
      recipientKey: "",
      provenTokens: 0,
      estimatedTokens: 0,
    };
    const zeroPriced = {
      recipientKey: "",
      provenMicros: 0,
      estimatedMicros: 0,
    };
    expect(output.allocation.buckets).toEqual([
      {
        priceKey: "",
        category: "",
        totalTokens: 0,
        unattributedTokens: 0,
        shares: [zeroShare],
      },
    ]);
    expect(output.allocation.recipients).toEqual([zeroShare]);
    expect(output.priced?.buckets).toEqual([
      {
        priceKey: "",
        unattributedMicros: 0,
        shares: [zeroPriced],
      },
    ]);
    expect(output.priced?.recipients).toEqual([zeroPriced]);
    expect(output.proofs).toEqual([
      {
        sourceKey: "",
        recipientKey: "",
        tokens: 0,
        method: UsageAssociationMethod.WorkItemRef,
      },
    ]);
    expect(output.unproven).toEqual([
      { sourceKey: "", reason: UnprovenUsageReason.MultiTargetRequest },
    ]);
  });

  it("returns an error row with only the keys it names", () => {
    expect(
      failure([
        row("total", { a: "1" }),
        row("error", { detail: ReconciliationFailureKind.DuplicateSource }),
      ])
    ).toEqual({ kind: ReconciliationFailureKind.DuplicateSource });

    expect(
      failure([
        row("error", {
          detail: ReconciliationFailureKind.AmbiguousSource,
          sourceKey: "s",
          recipientKey: "r",
          priceKey: "p",
          category: "c",
        }),
      ])
    ).toEqual({
      kind: ReconciliationFailureKind.AmbiguousSource,
      sourceKey: "s",
      recipientKey: "r",
      priceKey: "p",
      category: "c",
    });
  });

  it("prefers an error row over an earlier price error", () => {
    expect(
      failure([
        row("price_error", {
          detail: ReconciliationFailureKind.DuplicateRecipient,
        }),
        row("error", { detail: ReconciliationFailureKind.DuplicateSource }),
      ])
    ).toEqual({ kind: ReconciliationFailureKind.DuplicateSource });

    expect(
      failure([
        row("price_error", {
          detail: ReconciliationFailureKind.DuplicateRecipient,
        }),
      ])
    ).toEqual({ kind: ReconciliationFailureKind.DuplicateRecipient });
  });

  it("throws on a detail outside the contract's vocabularies", () => {
    expect(() =>
      assembleAllocation([row("error", { detail: "not_a_kind" })])
    ).toThrow(ZodError);
    expect(() =>
      assembleAllocation([row("proof", { detail: "not_a_method" })])
    ).toThrow(ZodError);
    expect(() =>
      assembleAllocation([row("unproven", { detail: "not_a_reason" })])
    ).toThrow(ZodError);
  });
});
