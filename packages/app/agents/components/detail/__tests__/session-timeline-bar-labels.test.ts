import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import {
  buildBucketBarLabels,
  hasSynthesizedBucketCosts,
  resolveTimelineCostDisclosure,
} from "../session-timeline-bar-labels";

function bucket(cost: number, label = "b"): ActivityBucket {
  return {
    label,
    cIn: cost,
    cOut: 0,
    cCache: 0,
    total: 1,
    toolStart: 0,
    tl0: 0,
    byModel: { "claude-sonnet": { cIn: cost, cOut: 0, cCache: 0 } },
  };
}

describe("hasSynthesizedBucketCosts", () => {
  it("marks a fallback strip on a zero-cost session as synthesized", () => {
    expect(
      hasSynthesizedBucketCosts({ activityBuckets: [], estimatedCost: 0 })
    ).toBe(true);
    expect(hasSynthesizedBucketCosts({ estimatedCost: 0 })).toBe(true);
  });

  it("does not mark a fallback strip that has real spend behind it", () => {
    expect(hasSynthesizedBucketCosts({ estimatedCost: 4.82 })).toBe(false);
  });

  it("does not mark persisted buckets, which are priced per event", () => {
    expect(
      hasSynthesizedBucketCosts({
        activityBuckets: [bucket(1.02)],
        estimatedCost: 0,
      })
    ).toBe(false);
  });

  it("treats a missing cost as unpriced rather than as measured", () => {
    const skewed = { estimatedCost: Number.NaN };
    expect(hasSynthesizedBucketCosts(skewed)).toBe(true);
  });
});

describe("resolveTimelineCostDisclosure", () => {
  it("leaves a measured strip publishing its money, flag on or off", () => {
    for (const disclosureEnabled of [true, false]) {
      expect(
        resolveTimelineCostDisclosure({
          costsSynthesized: false,
          disclosureEnabled,
          synthesized: false,
        })
      ).toEqual({ barCostsUnpublished: false, costUnmeasured: false });
    }
  });

  it("withdraws everything on a synthesized strip once the flag is on", () => {
    expect(
      resolveTimelineCostDisclosure({
        costsSynthesized: false,
        disclosureEnabled: true,
        synthesized: true,
      })
    ).toEqual({ barCostsUnpublished: true, costUnmeasured: true });
  });

  it("keeps ISS-5563's ungated label withdrawal while the flag is off", () => {
    expect(
      resolveTimelineCostDisclosure({
        costsSynthesized: true,
        disclosureEnabled: false,
        synthesized: true,
      })
    ).toEqual({ barCostsUnpublished: true, costUnmeasured: false });
  });

  it("never publishes labels a broader guard has already withdrawn", () => {
    for (const costsSynthesized of [true, false]) {
      for (const disclosureEnabled of [true, false]) {
        for (const synthesized of [true, false]) {
          const { barCostsUnpublished, costUnmeasured } =
            resolveTimelineCostDisclosure({
              costsSynthesized,
              disclosureEnabled,
              synthesized,
            });
          expect(!costUnmeasured || barCostsUnpublished).toBe(true);
        }
      }
    }
  });
});

describe("buildBucketBarLabels", () => {
  const buckets = [bucket(1.02), bucket(0.0025), bucket(0)];
  const maxCost = 1.02;

  it("prints the exact figure for a measured bucket", () => {
    const labels = buildBucketBarLabels({
      buckets,
      costsSynthesized: false,
      maxCost,
      unreadFromIndex: buckets.length,
    });

    expect(labels[0]).toBe("$1.02");
  });

  it("prints nothing anywhere when the strip's money was synthesized", () => {
    const labels = buildBucketBarLabels({
      buckets,
      costsSynthesized: true,
      maxCost,
      unreadFromIndex: buckets.length,
    });

    expect(labels.every((label) => label === null)).toBe(true);
    expect(labels).toHaveLength(buckets.length);
  });

  it("leaves the unread tail unlabelled", () => {
    const labels = buildBucketBarLabels({
      buckets,
      costsSynthesized: false,
      maxCost,
      unreadFromIndex: 1,
    });

    expect(labels[0]).toBe("$1.02");
    expect(labels[1]).toBeNull();
    expect(labels[2]).toBeNull();
  });

  it("returns one entry per bucket so the rail lines up with the bars", () => {
    const labels = buildBucketBarLabels({
      buckets,
      costsSynthesized: false,
      maxCost,
      unreadFromIndex: buckets.length,
    });

    expect(labels).toHaveLength(buckets.length);
  });
});
