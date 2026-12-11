import {
  AgentComponentKind,
  type ComponentVersion,
} from "@repo/api/src/types/agent-component";
import type { AgentComponentVersionUsage } from "@repo/api/src/types/agent-component-version-usage";
import { EMPTY_COHORT_DELIVERY_METRICS } from "@repo/api/src/types/analytics";
import { EMPTY_VERSION_SPEND } from "@repo/api/src/utils/version-spend";
import {
  DeltaSentiment,
  MetricPolarity,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import { describe, expect, it } from "vitest";
import {
  defaultCompareBaselineHash,
  VERSION_COMPARE_BOUNDED_CAVEAT,
  VERSION_COMPARE_NO_CHANGE_LABEL,
  VersionCompareDeltaState,
  VersionCompareDirection,
  versionCompareRows,
} from "../version-usage-compare";
import { versionUsageMetrics } from "../version-usage-view";

const CURRENT_HASH = "aaaaaaaa1111";
const MIDDLE_HASH = "bbbbbbbb2222";
const OLDEST_HASH = "cccccccc3333";

function entry(
  overrides: Partial<AgentComponentVersionUsage>
): AgentComponentVersionUsage {
  return {
    hash: CURRENT_HASH,
    invocations: null,
    sessions: null,
    locPerDollar: null,
    truncated: false,
    ...EMPTY_COHORT_DELIVERY_METRICS,
    ...EMPTY_VERSION_SPEND,
    ...overrides,
  };
}

const BASELINE = entry({
  hash: OLDEST_HASH,
  invocations: 40,
  sessions: 10,
  mergedPrs: 4,
  locPerDollar: 10,
  totalTokens: 1000,
  estimatedCostUsd: 20,
});
const CANDIDATE = entry({
  hash: CURRENT_HASH,
  invocations: 50,
  sessions: 8,
  mergedPrs: 4,
  locPerDollar: 12,
  totalTokens: 2500,
  estimatedCostUsd: 25,
});

const KIND = AgentComponentKind.Subagent;

function rowsFor(
  baseline: AgentComponentVersionUsage | undefined,
  candidate: AgentComponentVersionUsage | undefined
) {
  return versionCompareRows(KIND, baseline, candidate);
}

function rowByKey(
  baseline: AgentComponentVersionUsage | undefined,
  candidate: AgentComponentVersionUsage | undefined,
  key: string
) {
  const row = rowsFor(baseline, candidate).find((r) => r.key === key);
  if (!row) {
    throw new Error(`no compare row for ${key}`);
  }
  return row;
}

function revision(hash: string, isCurrent: boolean): ComponentVersion {
  return {
    hash,
    source: "",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent,
    content: `Body of ${hash}.`,
  };
}

describe("versionCompareRows — a computed delta", () => {
  it("states the change, its direction and its percent for a RISING metric", () => {
    const row = rowByKey(BASELINE, CANDIDATE, "invocations");

    expect(row.delta.state).toBe(VersionCompareDeltaState.Computed);
    if (row.delta.state === VersionCompareDeltaState.Incomparable) {
      throw new Error("expected a computed delta");
    }
    expect(row.delta.change).toBe(10);
    expect(row.delta.direction).toBe(VersionCompareDirection.Up);
    expect(row.delta.magnitude).toBe("10");
    expect(row.delta.percent).toBe("+25%");
    expect(row.delta.sentiment).toBe(DeltaSentiment.Neutral);
    expect(row.delta.verdict).toBeNull();
    expect(row.delta.disclosure).toBeNull();
  });

  it("states a FALLING metric as down, with an unsigned magnitude", () => {
    const row = rowByKey(BASELINE, CANDIDATE, "sessions");

    if (row.delta.state === VersionCompareDeltaState.Incomparable) {
      throw new Error("expected a computed delta");
    }
    expect(row.delta.change).toBe(-2);
    expect(row.delta.direction).toBe(VersionCompareDirection.Down);
    expect(row.delta.magnitude).toBe("2");
    expect(row.delta.percent).toBe("-20%");
  });

  it("scores LOC / $ — the one row with a good direction — and names the verdict", () => {
    const row = rowByKey(BASELINE, CANDIDATE, "loc-per-dollar");

    if (row.delta.state === VersionCompareDeltaState.Incomparable) {
      throw new Error("expected a computed delta");
    }
    expect(row.delta.change).toBe(2);
    expect(row.delta.sentiment).toBe(DeltaSentiment.Improvement);
    expect(row.delta.verdict).toBe("better");
    expect(row.delta.percent).toBe("+20%");
  });

  it("formats each row's magnitude in that row's OWN unit", () => {
    expect(rowByKey(BASELINE, CANDIDATE, "total-tokens").delta).toMatchObject({
      magnitude: "1.50k",
    });
    expect(rowByKey(BASELINE, CANDIDATE, "estimated-cost").delta).toMatchObject(
      { magnitude: "$5.00" }
    );
  });

  it("carries BOTH revisions' own figures beside the change", () => {
    const row = rowByKey(BASELINE, CANDIDATE, "invocations");

    expect(row.baseline).toEqual({ value: "40", measured: true });
    expect(row.candidate).toEqual({ value: "50", measured: true });
  });
});

describe("versionCompareRows — a genuine ZERO delta", () => {
  it("reads as No change, and is not the no-comparison state", () => {
    const row = rowByKey(BASELINE, CANDIDATE, "merged-prs");

    expect(row.delta.state).toBe(VersionCompareDeltaState.Computed);
    if (row.delta.state === VersionCompareDeltaState.Incomparable) {
      throw new Error("a flat delta is a measurement, not an absence");
    }
    expect(row.delta.change).toBe(0);
    expect(row.delta.direction).toBe(VersionCompareDirection.Unchanged);
    expect(row.delta.magnitude).toBe(VERSION_COMPARE_NO_CHANGE_LABEL);
    expect(row.delta.percent).toBe("0%");
    expect(row.delta.sentiment).toBe(DeltaSentiment.Neutral);
  });
});

describe("versionCompareRows — the delta reconciles with the two cells beside it", () => {
  it("reads as No change when both columns render the same figure, and drops the percent", () => {
    const baseline = entry({ hash: OLDEST_HASH, estimatedCostUsd: 20.401 });
    const candidate = entry({ hash: CURRENT_HASH, estimatedCostUsd: 20.403 });
    const row = rowByKey(baseline, candidate, "estimated-cost");

    expect(row.baseline.value).toBe("$20.40");
    expect(row.candidate.value).toBe("$20.40");
    if (row.delta.state === VersionCompareDeltaState.Incomparable) {
      throw new Error("two measured figures are comparable");
    }
    expect(row.delta.change).toBe(0);
    expect(row.delta.direction).toBe(VersionCompareDirection.Unchanged);
    expect(row.delta.magnitude).toBe(VERSION_COMPARE_NO_CHANGE_LABEL);
    expect(row.delta.percent).toBeNull();
  });

  it("still states a direction when the two columns render DIFFERENTLY", () => {
    const baseline = entry({ hash: OLDEST_HASH, estimatedCostUsd: 20 });
    const candidate = entry({ hash: CURRENT_HASH, estimatedCostUsd: 25 });
    const row = rowByKey(baseline, candidate, "estimated-cost");

    expect(row.baseline.value).toBe("$20.00");
    expect(row.candidate.value).toBe("$25.00");
    if (row.delta.state === VersionCompareDeltaState.Incomparable) {
      throw new Error("two measured figures are comparable");
    }
    expect(row.delta.change).toBe(5);
    expect(row.delta.direction).toBe(VersionCompareDirection.Up);
    expect(row.delta.percent).toBe("+25%");
  });

  it("states a SUB-DOLLAR cost change the cells now show, instead of two cells a dollar apart", () => {
    const baseline = entry({ hash: OLDEST_HASH, estimatedCostUsd: 20.4 });
    const candidate = entry({ hash: CURRENT_HASH, estimatedCostUsd: 20.6 });
    const row = rowByKey(baseline, candidate, "estimated-cost");

    expect(row.baseline.value).toBe("$20.40");
    expect(row.candidate.value).toBe("$20.60");
    if (row.delta.state === VersionCompareDeltaState.Incomparable) {
      throw new Error("two measured figures are comparable");
    }
    expect(row.delta.direction).toBe(VersionCompareDirection.Up);
    expect(row.delta.magnitude).toBe("$0.20");
    expect(row.delta.percent).not.toBeNull();
  });
});

describe("versionCompareRows — a BOUNDED operand", () => {
  it("publishes the delta and discloses the shortfall, rather than withholding it", () => {
    const bounded = entry({ ...CANDIDATE, truncated: true });
    const row = rowByKey(BASELINE, bounded, "invocations");

    expect(row.delta.state).toBe(VersionCompareDeltaState.Approximate);
    if (row.delta.state === VersionCompareDeltaState.Incomparable) {
      throw new Error("a bounded operand must not withhold the delta");
    }
    expect(row.delta.change).toBe(10);
    expect(row.delta.magnitude).toBe("10");
    expect(row.delta.disclosure).toBe(VERSION_COMPARE_BOUNDED_CAVEAT);
  });

  it("marks only the rows the bound actually reaches", () => {
    const bounded = entry({ ...CANDIDATE, truncated: true });

    expect(rowByKey(BASELINE, bounded, "sessions").delta.state).toBe(
      VersionCompareDeltaState.Approximate
    );
    expect(rowByKey(BASELINE, bounded, "estimated-cost").delta.state).toBe(
      VersionCompareDeltaState.Computed
    );
  });

  it("marks the LOC / $ change approximate when its COHORT was capped", () => {
    const sampled = entry({ ...CANDIDATE, mergedPrsTruncated: true });
    const row = rowByKey(BASELINE, sampled, "loc-per-dollar");

    expect(row.delta.state).toBe(VersionCompareDeltaState.Approximate);
    if (row.delta.state === VersionCompareDeltaState.Incomparable) {
      throw new Error("a sampled cohort must not withhold the ratio's delta");
    }
    expect(row.delta.change).toBe(2);
    expect(row.delta.disclosure).toBe(VERSION_COMPARE_BOUNDED_CAVEAT);
  });

  it("leaves the LOC / $ change EXACT when the cohort was whole", () => {
    const whole = entry({ ...CANDIDATE, mergedPrsTruncated: false });

    expect(rowByKey(BASELINE, whole, "loc-per-dollar").delta.state).toBe(
      VersionCompareDeltaState.Computed
    );
  });

  it("reads each spend row's OWN partial flag", () => {
    const partialCost = entry({ ...CANDIDATE, estimatedCostPartial: true });

    expect(rowByKey(BASELINE, partialCost, "estimated-cost").delta.state).toBe(
      VersionCompareDeltaState.Approximate
    );
    expect(rowByKey(BASELINE, partialCost, "total-tokens").delta.state).toBe(
      VersionCompareDeltaState.Computed
    );
  });
});

describe("versionCompareRows — an ABSENT operand", () => {
  it("names WHICH side is missing instead of dashing the slot", () => {
    const noCost = entry({ ...CANDIDATE, estimatedCostUsd: null });
    const row = rowByKey(BASELINE, noCost, "estimated-cost");

    expect(row.delta.state).toBe(VersionCompareDeltaState.Incomparable);
    if (row.delta.state !== VersionCompareDeltaState.Incomparable) {
      throw new Error("expected the incomparable state");
    }
    expect(row.delta.reason).toContain("This revision has no measured");
    expect(row.delta.reason).toContain(row.label);
    expect(row.delta.reason).toContain("the other one");
    expect(row.delta.reason).not.toContain("older");
  });

  it("names the OTHER side when that is the missing one", () => {
    const noCost = entry({ ...BASELINE, estimatedCostUsd: null });
    const row = rowByKey(noCost, CANDIDATE, "estimated-cost");

    if (row.delta.state !== VersionCompareDeltaState.Incomparable) {
      throw new Error("expected the incomparable state");
    }
    expect(row.delta.reason).toContain("The other revision has no measured");
    expect(row.delta.reason).not.toContain("older");
  });

  it("still renders every OTHER row's delta — one absence is not a table-wide refusal", () => {
    const noCost = entry({ ...CANDIDATE, estimatedCostUsd: null });

    expect(rowByKey(BASELINE, noCost, "invocations").delta.state).toBe(
      VersionCompareDeltaState.Computed
    );
    expect(rowByKey(BASELINE, noCost, "estimated-cost").baseline).toEqual({
      value: "$20.00",
      measured: true,
    });
  });

  it("distinguishes a NOT-COMPUTED figure from a measured zero on both sides", () => {
    const zero = entry({ ...CANDIDATE, invocations: 0 });
    const absent = entry({ ...CANDIDATE, invocations: null });

    const zeroRow = rowByKey(BASELINE, zero, "invocations");
    expect(zeroRow.candidate.value).toBe("0");
    expect(zeroRow.delta.state).toBe(VersionCompareDeltaState.Computed);

    const absentRow = rowByKey(BASELINE, absent, "invocations");
    expect(absentRow.candidate.value).toBe("—");
    expect(absentRow.delta.state).toBe(VersionCompareDeltaState.Incomparable);
  });

  it("reports both sides absent as such when no entry has arrived at all", () => {
    for (const row of rowsFor(undefined, undefined)) {
      expect(row.delta.state).toBe(VersionCompareDeltaState.Incomparable);
      if (row.delta.state !== VersionCompareDeltaState.Incomparable) {
        throw new Error("unreachable");
      }
      expect(row.delta.reason).toContain("Neither revision has a measured");
    }
  });
});

describe("versionCompareRows — the percent is EXTRA, never the comparison", () => {
  it("keeps the absolute change when pctDelta declines a near-zero baseline", () => {
    const fromZero = entry({ ...BASELINE, invocations: 0 });
    const row = rowByKey(fromZero, CANDIDATE, "invocations");

    if (row.delta.state === VersionCompareDeltaState.Incomparable) {
      throw new Error("a zero baseline is still a baseline for a difference");
    }
    expect(row.delta.percent).toBeNull();
    expect(row.delta.change).toBe(50);
    expect(row.delta.magnitude).toBe("50");
  });
});

describe("versionUsageMetrics — the row descriptors the compare divides", () => {
  it("declares a good direction for LOC / $ and for nothing else", () => {
    const rows = versionUsageMetrics(KIND, CANDIDATE);
    const scored = rows
      .filter((row) => row.polarity !== MetricPolarity.Neutral)
      .map((row) => row.key);

    expect(scored).toEqual(["loc-per-dollar"]);
  });

  it("carries the raw figure the compare subtracts, normalized to number | null", () => {
    const rows = versionUsageMetrics(KIND, entry({ invocations: 0 }));
    const invocations = rows.find((row) => row.key === "invocations");

    expect(invocations?.raw).toBe(0);
    expect(rows.find((row) => row.key === "sessions")?.raw).toBeNull();
  });
});

describe("defaultCompareBaselineHash — the second operand's default", () => {
  const options = [
    revision(CURRENT_HASH, true),
    revision(MIDDLE_HASH, false),
    revision(OLDEST_HASH, false),
  ];

  it("defaults to the revision immediately OLDER than the selection", () => {
    expect(defaultCompareBaselineHash(options, CURRENT_HASH)).toBe(MIDDLE_HASH);
  });

  it("falls back to the newer neighbour when the selection is the oldest", () => {
    expect(defaultCompareBaselineHash(options, OLDEST_HASH)).toBe(MIDDLE_HASH);
  });

  it("has no second operand when the history holds one revision", () => {
    expect(
      defaultCompareBaselineHash([revision(CURRENT_HASH, true)], CURRENT_HASH)
    ).toBeNull();
  });

  it("has no second operand when nothing is selected", () => {
    expect(defaultCompareBaselineHash(options, null)).toBeNull();
  });
});
