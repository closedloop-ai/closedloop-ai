import { describe, expect, it } from "vitest";
import {
  costBucketRawBounds,
  costFilterIncludesUnknown,
  DEFAULT_SESSION_QUALITY,
  getSessionCostBucket,
  hasPositiveCost,
  isExhaustiveCostFilter,
  isSessionVisibleForQuality,
  isSubstantiveSession,
  matchesChangePresence,
  matchesCostBucket,
  matchesPrAssociation,
  matchesUnknownCost,
  resolveSessionQuality,
  roundDisplayedCost,
  SESSION_CHANGE_PRESENCE_OPTIONS,
  SESSION_COST_BUCKETS,
  SESSION_COST_FILTER_OPTIONS,
  SESSION_PR_ASSOCIATION_OPTIONS,
  SESSION_QUALITY_VALUES,
  SESSION_STATUS_FILTER_VALUES,
  SESSION_UNKNOWN_COST_BUCKET_ID,
  SessionChangePresenceId,
  SessionPrAssociationId,
  sessionCostIsNumeric,
  sessionHasChanges,
} from "./agent-session-filters";
import { SESSION_STATUS } from "./types/session-status.ts";

describe("matchesCostBucket", () => {
  it("uses exclusive lower / inclusive upper bounds", () => {
    expect(matchesCostBucket(0, "under_1")).toBe(true);
    expect(matchesCostBucket(0.99, "under_1")).toBe(true);
    expect(matchesCostBucket(1, "under_1")).toBe(true);
    expect(matchesCostBucket(1, "from_1_to_10")).toBe(false);
    expect(matchesCostBucket(1.01, "from_1_to_10")).toBe(true);
    expect(matchesCostBucket(10, "from_1_to_10")).toBe(true);
    expect(matchesCostBucket(10, "from_10_to_50")).toBe(false);
    expect(matchesCostBucket(10.01, "from_10_to_50")).toBe(true);
    expect(matchesCostBucket(49.99, "from_10_to_50")).toBe(true);
    expect(matchesCostBucket(50, "from_10_to_50")).toBe(true);
    expect(matchesCostBucket(50, "from_50")).toBe(false);
  });

  it("treats the top bucket as unbounded above", () => {
    expect(matchesCostBucket(50.01, "from_50")).toBe(true);
    expect(matchesCostBucket(10_000, "from_50")).toBe(true);
    expect(matchesCostBucket(49.99, "from_50")).toBe(false);
    expect(matchesCostBucket(50, "from_50")).toBe(false);
  });

  it("returns false for an unknown bucket id", () => {
    expect(matchesCostBucket(5, "not_a_bucket")).toBe(false);
    expect(getSessionCostBucket("not_a_bucket")).toBeUndefined();
  });

  it("labels the first bucket ≤ $1 to match the inclusive boundary", () => {
    expect(getSessionCostBucket("under_1")?.label).toBe("≤ $1");
  });

  it("covers the full non-negative cost range with no gaps", () => {
    expect(SESSION_COST_BUCKETS[0].minCost).toBe(0);
    for (let i = 1; i < SESSION_COST_BUCKETS.length; i += 1) {
      expect(SESSION_COST_BUCKETS[i].minCost).toBe(
        SESSION_COST_BUCKETS[i - 1].maxCost
      );
    }
    expect(SESSION_COST_BUCKETS.at(-1)?.maxCost).toBeNull();
  });

  it("routes a displayed $N.00 boundary into exactly one bucket (no overlap)", () => {
    for (const value of [1, 10, 50]) {
      const matching = SESSION_COST_BUCKETS.filter((bucket) =>
        matchesCostBucket(value, bucket.id)
      );
      expect(matching).toHaveLength(1);
      expect(matching[0].maxCost).toBe(value);
    }
  });

  it("keeps a sub-dollar cost that DISPLAYS $1.00 inside the ≤ $1 cohort", () => {
    expect(matchesCostBucket(0.996, "under_1")).toBe(true);
    expect(matchesCostBucket(0.996, "from_1_to_10")).toBe(false);
    expect(matchesCostBucket(0.995, "under_1")).toBe(true);
    expect(matchesCostBucket(0.995, "from_1_to_10")).toBe(false);
  });

  it("keeps a cost that DISPLAYS $0.99 inside the ≤ $1 cohort", () => {
    expect(matchesCostBucket(0.994, "under_1")).toBe(true);
    expect(matchesCostBucket(0.994, "from_1_to_10")).toBe(false);
    expect(matchesCostBucket(0.99, "under_1")).toBe(true);
  });

  it("moves a cost that DISPLAYS $1.01 up into the $1 to $10 bucket", () => {
    expect(matchesCostBucket(1.006, "under_1")).toBe(false);
    expect(matchesCostBucket(1.006, "from_1_to_10")).toBe(true);
  });

  it("applies the same inclusive-upper boundary at every bucket edge", () => {
    expect(matchesCostBucket(9.996, "from_1_to_10")).toBe(true);
    expect(matchesCostBucket(9.996, "from_10_to_50")).toBe(false);
    expect(matchesCostBucket(49.996, "from_10_to_50")).toBe(true);
    expect(matchesCostBucket(49.996, "from_50")).toBe(false);
  });

  it("buckets an exact half-cent boundary session by its DISPLAYED value", () => {
    expect(matchesCostBucket(9.995, "from_1_to_10")).toBe(true);
    expect(matchesCostBucket(9.995, "from_10_to_50")).toBe(false);
    expect(matchesCostBucket(0.995, "under_1")).toBe(true);
    expect(matchesCostBucket(0.995, "from_1_to_10")).toBe(false);
  });
});

describe("roundDisplayedCost", () => {
  it("rounds to the 2dp the Cost cell displays", () => {
    expect(roundDisplayedCost(0.996)).toBe(1);
    expect(roundDisplayedCost(0.994)).toBe(0.99);
    expect(roundDisplayedCost(0.995)).toBe(1);
    expect(roundDisplayedCost(12.344)).toBe(12.34);
    expect(roundDisplayedCost(0)).toBe(0);
  });

  it("matches the display formatter at half-cent boundaries (no float drift)", () => {
    const displayed = (cost: number) =>
      Number(
        cost.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
          useGrouping: false,
        })
      );
    for (const cost of [0.995, 9.995, 1.005, 1.255, 49.995, 2.675, 0.125]) {
      expect(roundDisplayedCost(cost)).toBe(displayed(cost));
    }
    expect(roundDisplayedCost(9.995)).toBe(10);
  });
});

describe("costBucketRawBounds", () => {
  it("shifts the first bucket's inclusive-upper raw bound up by half a cent", () => {
    const underOne = getSessionCostBucket("under_1");
    if (!underOne) {
      throw new Error("under_1 bucket missing");
    }
    const bounds = costBucketRawBounds(underOne);
    expect(bounds.gte).toBeCloseTo(-0.005, 10);
    expect(bounds.lt).toBeCloseTo(1.005, 10);
  });

  it("shifts an interior bucket's exclusive lower up by half a cent", () => {
    const midBucket = getSessionCostBucket("from_1_to_10");
    if (!midBucket) {
      throw new Error("from_1_to_10 bucket missing");
    }
    const bounds = costBucketRawBounds(midBucket);
    expect(bounds.gte).toBeCloseTo(1.005, 10);
    expect(bounds.lt).toBeCloseTo(10.005, 10);
  });

  it("keeps an open-ended bucket's upper bound null", () => {
    const top = getSessionCostBucket("from_50");
    if (!top) {
      throw new Error("from_50 bucket missing");
    }
    const bounds = costBucketRawBounds(top);
    expect(bounds.lt).toBeNull();
    expect(bounds.gte).toBeCloseTo(50.005, 10);
  });

  it("selects rows by displayed value, matching matchesCostBucket", () => {
    for (const bucketId of [
      "under_1",
      "from_1_to_10",
      "from_10_to_50",
      "from_50",
    ]) {
      const bucket = getSessionCostBucket(bucketId);
      if (!bucket) {
        throw new Error(`${bucketId} bucket missing`);
      }
      const { gte, lt } = costBucketRawBounds(bucket);
      for (const raw of [
        0, 0.5, 0.994, 0.995, 0.996, 1, 1.006, 9.996, 10, 10.006, 49.996, 50,
        50.006,
      ]) {
        const inRawBounds = raw >= gte && (lt === null || raw < lt);
        expect(inRawBounds).toBe(matchesCostBucket(raw, bucketId));
      }
    }
  });
});

describe("sessionCostIsNumeric (FEA-4294 / ISS-4481)", () => {
  it("treats a priced cost as numeric", () => {
    expect(sessionCostIsNumeric({ estimatedCost: 0.5 })).toBe(true);
    expect(sessionCostIsNumeric({ estimatedCost: 12.34 })).toBe(true);
  });

  it("treats an unknown/blank cost (renders — ) as NOT numeric", () => {
    expect(sessionCostIsNumeric({ estimatedCost: 0 })).toBe(false);
    expect(sessionCostIsNumeric({ estimatedCost: 0, billingMode: null })).toBe(
      false
    );
    expect(sessionCostIsNumeric({ estimatedCost: 0, billingMode: "api" })).toBe(
      false
    );
  });

  it("treats a WORKED $0 subscription session (shows a $ figure) as numeric", () => {
    expect(
      sessionCostIsNumeric({
        estimatedCost: 0,
        billingMode: "max_20x",
        turns: 3,
      })
    ).toBe(true);
    expect(
      sessionCostIsNumeric({
        estimatedCost: 0,
        billingMode: "pro",
        outputTokens: 120,
      })
    ).toBe(true);
  });

  it("treats a NO-WORK $0 subscription session (renders — ) as NOT numeric", () => {
    expect(
      sessionCostIsNumeric({ estimatedCost: 0, billingMode: "max_20x" })
    ).toBe(false);
    expect(
      sessionCostIsNumeric({
        estimatedCost: 0,
        billingMode: "pro",
        turns: 0,
        toolUseCount: 0,
      })
    ).toBe(false);
  });

  it("ISS-12260: answers a never-priced null cost as it answers 0", () => {
    const shapes = [
      {},
      { billingMode: "api", inputTokens: 1000 },
      { billingMode: "max_20x", turns: 3 },
      { billingMode: "pro" },
    ];
    for (const shape of shapes) {
      expect(sessionCostIsNumeric({ ...shape, estimatedCost: null })).toBe(
        sessionCostIsNumeric({ ...shape, estimatedCost: 0 })
      );
      expect(matchesUnknownCost({ ...shape, estimatedCost: null })).toBe(
        matchesUnknownCost({ ...shape, estimatedCost: 0 })
      );
    }
    expect(hasPositiveCost(null)).toBe(false);
    expect(hasPositiveCost(0)).toBe(false);
    expect(hasPositiveCost(0.01)).toBe(true);
  });
});

describe("matchesUnknownCost (ISS-4481)", () => {
  it("matches exactly the rows that render — : non-subscription, non-positive cost", () => {
    expect(matchesUnknownCost({ estimatedCost: 0 })).toBe(true);
    expect(matchesUnknownCost({ estimatedCost: 0, billingMode: null })).toBe(
      true
    );
    expect(matchesUnknownCost({ estimatedCost: 0, billingMode: "api" })).toBe(
      true
    );
  });

  it("does NOT match a priced session (renders a $ figure)", () => {
    expect(matchesUnknownCost({ estimatedCost: 0.5 })).toBe(false);
    expect(matchesUnknownCost({ estimatedCost: 12.34 })).toBe(false);
  });

  it("does NOT match a WORKED $0 subscription session (still shows a $ figure)", () => {
    expect(
      matchesUnknownCost({ estimatedCost: 0, billingMode: "max_20x", turns: 3 })
    ).toBe(false);
    expect(
      matchesUnknownCost({
        estimatedCost: 0,
        billingMode: "pro",
        outputTokens: 120,
      })
    ).toBe(false);
  });

  it("MATCHES a NO-WORK $0 subscription session (renders — , codex P2 gap)", () => {
    expect(
      matchesUnknownCost({ estimatedCost: 0, billingMode: "max_20x" })
    ).toBe(true);
    expect(
      matchesUnknownCost({ estimatedCost: 0, billingMode: "pro", turns: 0 })
    ).toBe(true);
  });

  it("is the exact complement of sessionCostIsNumeric for every case", () => {
    const cases = [
      { estimatedCost: 0 },
      { estimatedCost: 0, billingMode: null },
      { estimatedCost: 0, billingMode: "api" },
      { estimatedCost: 0, billingMode: "max_20x" },
      { estimatedCost: 0, billingMode: "max_20x", turns: 5 },
      { estimatedCost: 0.5 },
      { estimatedCost: 99, billingMode: "pro" },
    ];
    for (const signals of cases) {
      expect(matchesUnknownCost(signals)).toBe(!sessionCostIsNumeric(signals));
    }
  });
});

describe("isExhaustiveCostFilter (ISS-4481 shafty thread)", () => {
  const everyId = SESSION_COST_FILTER_OPTIONS.map((option) => option.id);

  it("is true when every numeric bucket AND Unknown are selected", () => {
    expect(isExhaustiveCostFilter(everyId)).toBe(true);
    expect(isExhaustiveCostFilter([...everyId, ...everyId, "junk"])).toBe(true);
  });

  it("is false when any option is missing", () => {
    expect(isExhaustiveCostFilter(everyId.slice(1))).toBe(false);
    expect(
      isExhaustiveCostFilter(SESSION_COST_BUCKETS.map((bucket) => bucket.id))
    ).toBe(false);
    expect(isExhaustiveCostFilter([SESSION_UNKNOWN_COST_BUCKET_ID])).toBe(
      false
    );
  });

  it("is false for empty or absent selections", () => {
    expect(isExhaustiveCostFilter([])).toBe(false);
    expect(isExhaustiveCostFilter(undefined)).toBe(false);
  });
});

describe("costFilterIncludesUnknown (ISS-4481)", () => {
  it("is true only when the Unknown id is present", () => {
    expect(costFilterIncludesUnknown([SESSION_UNKNOWN_COST_BUCKET_ID])).toBe(
      true
    );
    expect(
      costFilterIncludesUnknown(["under_1", SESSION_UNKNOWN_COST_BUCKET_ID])
    ).toBe(true);
  });

  it("is false for numeric-only, empty, or absent arrays", () => {
    expect(costFilterIncludesUnknown(["under_1", "from_50"])).toBe(false);
    expect(costFilterIncludesUnknown([])).toBe(false);
    expect(costFilterIncludesUnknown(undefined)).toBe(false);
  });
});

describe("SESSION_COST_FILTER_OPTIONS (ISS-4481)", () => {
  it("equals the numeric buckets plus a trailing Unknown option (== displayed cost states)", () => {
    expect(SESSION_COST_FILTER_OPTIONS.map((option) => option.id)).toEqual([
      ...SESSION_COST_BUCKETS.map((bucket) => bucket.id),
      SESSION_UNKNOWN_COST_BUCKET_ID,
    ]);
  });

  it("labels the Unknown option 'Unknown'", () => {
    const unknown = SESSION_COST_FILTER_OPTIONS.at(-1);
    expect(unknown?.id).toBe(SESSION_UNKNOWN_COST_BUCKET_ID);
    expect(unknown?.label).toBe("Unknown");
  });

  it("does NOT leak the Unknown id into the numeric-bucket lookup", () => {
    expect(
      getSessionCostBucket(SESSION_UNKNOWN_COST_BUCKET_ID)
    ).toBeUndefined();
    expect(matchesCostBucket(0, SESSION_UNKNOWN_COST_BUCKET_ID)).toBe(false);
  });
});

describe("sessionHasChanges", () => {
  it("is true when any diff count is greater than zero", () => {
    expect(sessionHasChanges({ filesChanged: 1 })).toBe(true);
    expect(sessionHasChanges({ linesAdded: 3 })).toBe(true);
    expect(sessionHasChanges({ linesRemoved: 2 })).toBe(true);
  });

  it("is false when every diff count is null/undefined/zero", () => {
    expect(sessionHasChanges({})).toBe(false);
    expect(
      sessionHasChanges({ filesChanged: 0, linesAdded: 0, linesRemoved: 0 })
    ).toBe(false);
    expect(
      sessionHasChanges({
        filesChanged: null,
        linesAdded: null,
        linesRemoved: null,
      })
    ).toBe(false);
  });
});

describe("matchesChangePresence", () => {
  it("maps has_changes / no_changes to the change-presence boolean", () => {
    expect(
      matchesChangePresence(true, SessionChangePresenceId.HasChanges)
    ).toBe(true);
    expect(
      matchesChangePresence(false, SessionChangePresenceId.HasChanges)
    ).toBe(false);
    expect(
      matchesChangePresence(false, SessionChangePresenceId.NoChanges)
    ).toBe(true);
    expect(matchesChangePresence(true, SessionChangePresenceId.NoChanges)).toBe(
      false
    );
  });

  it("returns false for an unknown option id", () => {
    expect(matchesChangePresence(true, "nope")).toBe(false);
  });

  it("wires the options list to the canonical ids (SSOT, ISS-4548)", () => {
    expect(SESSION_CHANGE_PRESENCE_OPTIONS.map((o) => o.id)).toEqual([
      SessionChangePresenceId.HasChanges,
      SessionChangePresenceId.NoChanges,
    ]);
  });

  it("pins the wire values old desktop clients still send", () => {
    expect([
      SessionChangePresenceId.HasChanges,
      SessionChangePresenceId.NoChanges,
    ]).toEqual(["has_changes", "no_changes"]);
  });
});

describe("matchesPrAssociation", () => {
  it("maps has_pr / no_pr to the pull-request boolean", () => {
    expect(matchesPrAssociation(true, SessionPrAssociationId.HasPr)).toBe(true);
    expect(matchesPrAssociation(false, SessionPrAssociationId.HasPr)).toBe(
      false
    );
    expect(matchesPrAssociation(false, SessionPrAssociationId.NoPr)).toBe(true);
    expect(matchesPrAssociation(true, SessionPrAssociationId.NoPr)).toBe(false);
  });

  it("returns false for an unknown option id", () => {
    expect(matchesPrAssociation(true, "nope")).toBe(false);
  });

  it("wires the options list to the canonical ids (SSOT, ISS-4548)", () => {
    expect(SESSION_PR_ASSOCIATION_OPTIONS.map((o) => o.id)).toEqual([
      SessionPrAssociationId.HasPr,
      SessionPrAssociationId.NoPr,
    ]);
  });

  it("pins the wire values old desktop clients still send", () => {
    expect([SessionPrAssociationId.HasPr, SessionPrAssociationId.NoPr]).toEqual(
      ["has_pr", "no_pr"]
    );
  });
});

describe("isSubstantiveSession (FEA-3284)", () => {
  it("classifies a 0-turn / 0-token / 0-tool / 0-invocation session as idle", () => {
    expect(
      isSubstantiveSession({
        turns: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        toolUseCount: 0,
        componentInvocationCount: 0,
      })
    ).toBe(false);
  });

  it("treats an all-null (pre-backfill / event-less) session as idle", () => {
    expect(isSubstantiveSession({})).toBe(false);
    expect(
      isSubstantiveSession({
        turns: null,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        toolUseCount: null,
      })
    ).toBe(false);
  });

  it("is substantive with at least one turn", () => {
    expect(isSubstantiveSession({ turns: 1 })).toBe(true);
  });

  it("is substantive on tokens only (each token kind counts)", () => {
    expect(isSubstantiveSession({ inputTokens: 1 })).toBe(true);
    expect(isSubstantiveSession({ outputTokens: 1 })).toBe(true);
    expect(isSubstantiveSession({ cacheReadTokens: 1 })).toBe(true);
    expect(isSubstantiveSession({ cacheWriteTokens: 1 })).toBe(true);
  });

  it("is substantive on tool-use only", () => {
    expect(isSubstantiveSession({ toolUseCount: 1 })).toBe(true);
  });

  it("is substantive on component invocations only (ISS-5801)", () => {
    expect(isSubstantiveSession({ componentInvocationCount: 1 })).toBe(true);
    expect(
      isSubstantiveSession({
        turns: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        toolUseCount: 0,
        componentInvocationCount: 3,
      })
    ).toBe(true);
  });

  it("does not count negative sentinel values as substantive", () => {
    expect(
      isSubstantiveSession({
        turns: -1,
        inputTokens: -5,
        toolUseCount: -1,
        componentInvocationCount: -1,
      })
    ).toBe(false);
  });

  it("pins the quality contract vocabulary + defaults", () => {
    expect(SESSION_QUALITY_VALUES).toEqual(["substantive", "idle", "all"]);
    expect(DEFAULT_SESSION_QUALITY).toBe("all");
  });

  it("resolveSessionQuality is fail-open: absent resolves to the default, explicit passes through", () => {
    expect(resolveSessionQuality(undefined)).toBe("all");
    expect(resolveSessionQuality(null)).toBe("all");
    expect(resolveSessionQuality("substantive")).toBe("substantive");
    expect(resolveSessionQuality("idle")).toBe("idle");
    expect(resolveSessionQuality("all")).toBe("all");
  });
});

describe("isSessionVisibleForQuality (FEA-4145)", () => {
  it("substantive shows only substantive sessions", () => {
    expect(isSessionVisibleForQuality(true, "substantive")).toBe(true);
    expect(isSessionVisibleForQuality(false, "substantive")).toBe(false);
  });

  it("idle shows only idle (non-substantive) sessions", () => {
    expect(isSessionVisibleForQuality(false, "idle")).toBe(true);
    expect(isSessionVisibleForQuality(true, "idle")).toBe(false);
  });

  it("all shows both substantive and idle sessions", () => {
    expect(isSessionVisibleForQuality(true, "all")).toBe(true);
    expect(isSessionVisibleForQuality(false, "all")).toBe(true);
  });
});

describe("SESSION_STATUS_FILTER_VALUES (ISS-4586 / ISS-4858)", () => {
  it("offers exactly the canonical Active/Inactive/Error vocabulary, in lifecycle order", () => {
    expect(SESSION_STATUS_FILTER_VALUES).toEqual([
      SESSION_STATUS.ACTIVE,
      SESSION_STATUS.INACTIVE,
      SESSION_STATUS.ERROR,
    ]);
  });

  it("no longer offers the retired display-only Waiting/Stale/Unknown facet values", () => {
    expect(SESSION_STATUS_FILTER_VALUES).not.toContain("waiting");
    expect(SESSION_STATUS_FILTER_VALUES).not.toContain("stale");
    expect(SESSION_STATUS_FILTER_VALUES).not.toContain("unknown");
  });

  it("never offers the retired completed/abandoned values", () => {
    expect(SESSION_STATUS_FILTER_VALUES).not.toContain("completed");
    expect(SESSION_STATUS_FILTER_VALUES).not.toContain("abandoned");
  });
});
