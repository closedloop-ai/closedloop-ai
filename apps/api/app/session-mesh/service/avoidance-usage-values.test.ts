import { describe, expect, it } from "vitest";
import type { SessionUsageAllocation } from "@/app/agent-sessions/service/attribution/session-allocation-service";
import { measuredSharedUsage } from "./avoidance-usage-values";

const shared = {
  recipientKey: "shared",
  provenTokens: 0,
  estimatedTokens: 0,
  unpricedProvenTokens: 0,
};
const unrelated = {
  recipientKey: "other",
  provenTokens: 100,
  estimatedTokens: 0,
};
const money = { recipientKey: "shared", provenMicros: 0, estimatedMicros: 0 };
const measured: SessionUsageAllocation = {
  allocation: {
    totalTokens: 100,
    unattributedTokens: 0,
    buckets: [],
    recipients: [shared, unrelated],
  },
  priced: null,
  coverage: {
    unpricedTokens: 0,
    allocatedCostMicros: 0,
    sessionCostGapMicros: null,
  },
  unitCount: 1,
  sourceEventWindow: { earliest: new Date(0), latest: new Date(0) },
  dayShares: [],
  evidenceVersion: 1,
};

describe("Mesh proven shared-work operands", () => {
  it("preserves genuine zero when all measured usage is proven to unrelated work", () => {
    expect(measuredSharedUsage(measured, shared, money)).toEqual({
      tokens: 0,
      costUsd: 0,
    });
  });

  it("does not infer zero from missing units or recipient proof", () => {
    expect(measuredSharedUsage(null, undefined, undefined)).toEqual({
      tokens: null,
      costUsd: null,
    });
    expect(
      measuredSharedUsage({ ...measured, unitCount: 0 }, shared, money)
    ).toEqual({ tokens: null, costUsd: null });
    expect(measuredSharedUsage(measured, undefined, money)).toEqual({
      tokens: null,
      costUsd: null,
    });
  });

  it("keeps zero unknown when unproven usage could belong to the shared task", () => {
    const estimated = { ...shared, estimatedTokens: 20 };
    expect(
      measuredSharedUsage(
        {
          ...measured,
          allocation: { ...measured.allocation, recipients: [estimated] },
        },
        estimated,
        money
      )
    ).toEqual({ tokens: null, costUsd: null });
    expect(
      measuredSharedUsage(
        {
          ...measured,
          allocation: { ...measured.allocation, unattributedTokens: 20 },
        },
        shared,
        money
      )
    ).toEqual({ tokens: null, costUsd: null });
  });

  it("excludes estimated pools and keeps missing prices unknown", () => {
    const proven = { ...shared, provenTokens: 120, estimatedTokens: 900 };
    expect(
      measuredSharedUsage(measured, proven, {
        ...money,
        provenMicros: 2_400_000,
        estimatedMicros: 90_000_000,
      })
    ).toEqual({ tokens: 120, costUsd: 2.4 });
    expect(
      measuredSharedUsage(
        { ...measured, coverage: { ...measured.coverage, unpricedTokens: 1 } },
        { ...proven, unpricedProvenTokens: 1 },
        money
      )
    ).toEqual({ tokens: 120, costUsd: null });
  });

  it("retains the recipient's priced proof when unrelated usage has no price", () => {
    const proven = { ...shared, provenTokens: 120, estimatedTokens: 900 };
    expect(
      measuredSharedUsage(
        {
          ...measured,
          coverage: { ...measured.coverage, unpricedTokens: 800 },
        },
        proven,
        { ...money, provenMicros: 2_400_000, estimatedMicros: 90_000_000 }
      )
    ).toEqual({ tokens: 120, costUsd: 2.4 });
  });

  it("keeps price unknown for legacy reads lacking recipient coverage", () => {
    expect(
      measuredSharedUsage(
        measured,
        { recipientKey: "shared", provenTokens: 120, estimatedTokens: 0 },
        money
      )
    ).toEqual({ tokens: 120, costUsd: null });
  });
});
