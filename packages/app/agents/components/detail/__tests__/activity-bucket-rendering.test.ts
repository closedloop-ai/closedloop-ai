import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { formatCost } from "@repo/app/shared/lib/format-utils";
import { describe, expect, it } from "vitest";
import {
  BucketJumpBlock,
  formatBucketBarLabel,
  formatBucketTooltipMoney,
  formatBucketTooltipTotal,
  getBarStyle,
  getBucketButtonLabel,
  getBucketCost,
  getBucketJumpHint,
  getBucketKey,
  getBucketReachClass,
  getRowPercent,
  getUnreadFromIndex,
  isInteriorGap,
} from "../activity-bucket-rendering";

function bucket(overrides: Partial<ActivityBucket> = {}): ActivityBucket {
  return {
    label: "12:00",
    cIn: 0,
    cOut: 0,
    cCache: 0,
    total: 0,
    toolStart: 0,
    tl0: null,
    byModel: {},
    ...overrides,
  };
}

describe("getBucketCost", () => {
  it("sums input, output, and cache costs", () => {
    expect(getBucketCost(bucket({ cIn: 1.5, cOut: 2.0, cCache: 0.5 }))).toBe(
      4.0
    );
  });

  it("returns 0 for a zero-cost bucket", () => {
    expect(getBucketCost(bucket())).toBe(0);
  });
});

describe("isInteriorGap", () => {
  it("returns true for a zero-cost bucket between two non-zero buckets", () => {
    const buckets = [bucket({ cIn: 1 }), bucket(), bucket({ cOut: 1 })];
    expect(isInteriorGap(1, buckets)).toBe(true);
  });

  it("returns false for a trailing zero-cost bucket", () => {
    const buckets = [bucket({ cIn: 1 }), bucket()];
    expect(isInteriorGap(1, buckets)).toBe(false);
  });

  it("returns false for a leading zero-cost bucket", () => {
    const buckets = [bucket(), bucket({ cIn: 1 })];
    expect(isInteriorGap(0, buckets)).toBe(false);
  });

  it("returns false for a non-zero bucket", () => {
    const buckets = [
      bucket({ cIn: 1 }),
      bucket({ cOut: 2 }),
      bucket({ cCache: 1 }),
    ];
    expect(isInteriorGap(1, buckets)).toBe(false);
  });

  it("handles multiple consecutive interior gaps", () => {
    const buckets = [
      bucket({ cIn: 1 }),
      bucket(),
      bucket(),
      bucket({ cOut: 1 }),
    ];
    expect(isInteriorGap(1, buckets)).toBe(true);
    expect(isInteriorGap(2, buckets)).toBe(true);
  });
});

describe("getBarStyle", () => {
  it("returns gap style for interior gaps", () => {
    const style = getBarStyle(0, 10, true);
    expect(style.height).toBe(4);
    expect(style.barClass).toBe("cb-gap");
    expect(style.showLabel).toBe(false);
  });

  it("returns idle style for non-gap zero-cost", () => {
    const style = getBarStyle(0, 10, false);
    expect(style.height).toBe(0);
    expect(style.barClass).toBe("idle");
    expect(style.showLabel).toBe(false);
  });

  it("returns stacked style with sqrt-scaled height for active buckets", () => {
    const style = getBarStyle(4, 16, false);
    expect(style.barClass).toBe("stacked");
    expect(style.height).toBe(
      Math.max(9, Math.round((Math.sqrt(4) / Math.sqrt(16)) * 100))
    );
  });
});

describe("getBucketKey", () => {
  it("returns the bucket key when present", () => {
    expect(getBucketKey(bucket({ key: "my-key" }), 0)).toBe("my-key");
  });

  it("builds a composite key from bucket fields when key is absent", () => {
    const b = bucket({
      label: "13:00",
      tl0: 12_345,
      total: 10,
      toolStart: 2,
      cCache: 0.5,
      cOut: 1.0,
      cIn: 0.25,
    });
    expect(getBucketKey(b, 3)).toBe("3:13:00:12345:10:2:0.5:1:0.25");
  });

  it("uses 'idle' as tl0 placeholder when tl0 is null", () => {
    const b = bucket({ label: "14:00" });
    expect(getBucketKey(b, 5)).toBe("5:14:00:idle:0:0:0:0:0");
  });

  it("returns a missing-bucket sentinel when bucket is undefined", () => {
    expect(getBucketKey(undefined, 7)).toBe("missing-bucket-7");
  });
});

describe("getUnreadFromIndex", () => {
  it("marks nothing unread when the event stream was read whole", () => {
    const buckets = [bucket({ cIn: 1 }), bucket(), bucket()];
    expect(getUnreadFromIndex(buckets, false)).toBe(buckets.length);
  });

  it("marks everything after the last plotted bucket unread", () => {
    const buckets = [bucket({ cIn: 1 }), bucket({ total: 3 }), bucket()];
    expect(getUnreadFromIndex(buckets, true)).toBe(2);
  });

  it("counts an eventful zero-cost bucket as plotted", () => {
    const buckets = [bucket({ cIn: 1 }), bucket({ total: 2 })];
    expect(getUnreadFromIndex(buckets, true)).toBe(buckets.length);
  });

  it("marks the whole strip unread when the cut left nothing plotted", () => {
    expect(getUnreadFromIndex([bucket(), bucket()], true)).toBe(0);
  });
});

describe("getBucketReachClass", () => {
  it("marks a bucket that has a transcript anchor", () => {
    expect(getBucketReachClass(bucket({ tl0: 4 }), false)).toBe("reach");
    expect(getBucketReachClass(bucket({ tl0: 4 }))).toBe("reach");
  });

  it("leaves an anchorless bucket unmarked", () => {
    expect(getBucketReachClass(bucket({ tl0: null }), false)).toBe("");
    expect(getBucketReachClass(bucket({ tl0: null }), true)).toBe("");
  });

  it("treats row 0 as a real anchor rather than a falsy miss", () => {
    expect(getBucketReachClass(bucket({ tl0: 0 }), false)).toBe("reach");
  });

  it("leaves a bucket unmarked when its anchored jump cannot land", () => {
    expect(
      getBucketReachClass(
        bucket({ tl0: 4 }),
        false,
        BucketJumpBlock.NotInReadTranscript
      )
    ).toBe("");
    expect(getBucketReachClass(bucket({ tl0: 4 }), false, null)).toBe("reach");
  });

  it("withholds the target for every block reason", () => {
    for (const block of Object.values(BucketJumpBlock)) {
      expect(getBucketReachClass(bucket({ tl0: 4 }), false, block)).toBe("");
    }
  });

  it("leaves a disabled bar unmarked even when it has an anchor", () => {
    expect(getBucketReachClass(bucket({ tl0: 4 }), true)).toBe("");
    expect(getBucketReachClass(bucket({ tl0: 0 }), true)).toBe("");
  });
});

describe("getRowPercent", () => {
  it("centres on the last bucket whose anchor is at or before the active row", () => {
    const buckets = [
      bucket({ tl0: 0 }),
      bucket({ tl0: 10 }),
      bucket({ tl0: 20 }),
      bucket({ tl0: 30 }),
    ];
    expect(getRowPercent(25, buckets)).toBeCloseTo(62.5);
  });

  it("skips anchorless buckets when choosing the marked bucket", () => {
    const buckets = [bucket({ tl0: 0 }), bucket({ tl0: null }), bucket()];
    expect(getRowPercent(99, buckets)).toBeCloseTo((0.5 / 3) * 100);
  });

  it("returns 0 when there is no active row or no buckets", () => {
    expect(getRowPercent(null, [bucket({ tl0: 0 })])).toBe(0);
    expect(getRowPercent(5, [])).toBe(0);
  });
});

describe("formatBucketBarLabel", () => {
  it("prints the reported figure at full precision instead of rounding it to $1", () => {
    expect(formatBucketBarLabel(1.02)).toBe("$1.02");
  });

  it("keeps the cents the old whole-dollar rounding discarded", () => {
    expect(formatBucketBarLabel(1.49)).toBe("$1.49");
    expect(formatBucketBarLabel(1.5)).toBe("$1.50");
    expect(formatBucketBarLabel(12.34)).toBe("$12.34");
    expect(formatBucketBarLabel(999.99)).toBe("$999.99");
  });

  it("no longer widens a sub-dollar figure to a single decimal", () => {
    expect(formatBucketBarLabel(0.42)).toBe("$0.42");
  });

  it("shows a real sub-cent bucket rather than flattening it to $0.00", () => {
    expect(formatBucketBarLabel(0.0042)).not.toBe("$0.00");
    expect(formatBucketBarLabel(0.0042)).toContain("0.004");
  });

  it("marks an abbreviated figure as approximate so it cannot be read as exact", () => {
    const label = formatBucketBarLabel(1108.86);
    expect(label.startsWith("~$")).toBe(true);
    expect(label).not.toBe("$1109");
    expect(label).toBe("~$1.1k");
  });

  it("switches to the marked abbreviation exactly at the width threshold", () => {
    expect(formatBucketBarLabel(999.99).startsWith("~")).toBe(false);
    expect(formatBucketBarLabel(1000).startsWith("~")).toBe(true);
  });

  it("agrees with the shared currency formatter across the exact band", () => {
    for (const cost of [0.01, 0.42, 1.02, 1.49, 12.34, 250, 999.99]) {
      expect(formatBucketBarLabel(cost)).toBe(formatCost(cost));
    }
  });
});

describe("bar label and tooltip header agree about one bucket", () => {
  it("does not read a real sub-cent bucket as free in the tooltip header", () => {
    expect(formatBucketTooltipTotal(0.0042)).not.toBe("$0.00");
    expect(formatBucketTooltipTotal(0.0042)).toBe(formatBucketBarLabel(0.0042));
  });

  it("agrees with the bar label across the whole exact band", () => {
    for (const cost of [0.0042, 0.01, 0.42, 1.02, 1.49, 12.34, 999.99]) {
      expect(formatBucketTooltipTotal(cost)).toBe(formatBucketBarLabel(cost));
    }
  });

  it("refines rather than contradicts the bar above the abbreviation floor", () => {
    expect(formatBucketBarLabel(1108.86)).toBe("~$1.1k");
    expect(formatBucketTooltipTotal(1108.86)).toBe("$1,108.86");
  });

  it("keeps the per-model breakdown rows on their deliberate sub-cent floor", () => {
    expect(formatBucketTooltipMoney(0.0042, 1.02)).toBe("$0.00");
    expect(formatBucketTooltipMoney(1.02, 1.02)).toBe("$1.02");
  });

  it("does not print an all-zero decomposition under a sub-cent header", () => {
    const bucketTotal = 0.0042;
    const slices = [0.0029, 0.001, 0.0003];

    for (const slice of slices) {
      expect(formatBucketTooltipMoney(slice, bucketTotal)).not.toBe("$0.00");
    }
    expect(formatBucketTooltipMoney(bucketTotal, bucketTotal)).toBe(
      formatBucketTooltipTotal(bucketTotal)
    );
  });
});

describe("the bucket tooltip's three jump answers stay distinct (ISS-5843)", () => {
  it("gives each state its own sentence", () => {
    const anchored = bucket({ tl0: 4 });

    const hints = [
      getBucketJumpHint(anchored, BucketJumpBlock.NoTurn),
      getBucketJumpHint(anchored, BucketJumpBlock.NotInReadTranscript),
      getBucketJumpHint(anchored, null),
    ];

    expect(hints).toEqual([
      " | nothing to open here",
      " | not in the transcript on screen",
      " | click to open in trace",
    ]);
    expect(new Set(hints).size).toBe(hints.length);
  });

  it("says nothing at all about a click on an unanchored, unblocked bar", () => {
    expect(getBucketJumpHint(bucket({ tl0: null }), null)).toBe("");
  });

  it("drops the jump promise from the name of any blocked bar", () => {
    const anchored = bucket({ tl0: 4, label: "45m" });

    expect(getBucketButtonLabel(anchored, null)).toBe(
      "Jump to activity bucket 45m"
    );
    for (const block of Object.values(BucketJumpBlock)) {
      expect(getBucketButtonLabel(anchored, block)).toBe("Activity bucket 45m");
    }
  });
});
