import { describe, expect, it } from "vitest";
import {
  computeDeliveryKpiResult,
  computeDeliveryKpis,
  type DeliveryKpiResult,
} from "./compute.ts";
import { makePr, makeRows, makeSession } from "./fixtures.test-helpers.ts";
import {
  NormalizedBranchStatus,
  type NormalizedDeliveryRows,
  NormalizedPrState,
} from "./normalized-rows.ts";
import { ssotMergeRateFromCounts } from "./parity.ts";
import {
  DELIVERY_KPI_REGISTRY,
  type DeliveryKpiDefinition,
  DeliveryKpiKey,
} from "./registry.ts";

function raw(result: DeliveryKpiResult, key: DeliveryKpiKey): number | null {
  const v = result.values.get(key);
  return v === undefined ? null : v;
}

function kpiValue(
  rows: NormalizedDeliveryRows,
  key: DeliveryKpiKey
): number | null {
  return computeDeliveryKpiResult(rows).values.get(key) ?? null;
}

function isFiniteNumber(n: number | null): n is number {
  return n !== null && Number.isFinite(n);
}

const round = (x: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
};

function representativeFixtures(): {
  name: string;
  rows: NormalizedDeliveryRows;
}[] {
  return [
    { name: "empty window", rows: makeRows() },
    {
      name: "single merged PR",
      rows: makeRows({
        prs: [makePr({ state: NormalizedPrState.Merged, mergedAt: 100 })],
        sessions: [makeSession({ costUsd: 10, tokens: 5000 })],
      }),
    },
    {
      name: "merged + closed (decided mix)",
      rows: makeRows({
        prs: [
          makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
          makePr({ state: NormalizedPrState.Merged, mergedAt: 150 }),
          makePr({
            state: NormalizedPrState.Closed,
            mergedAt: null,
            closedAt: 120,
          }),
        ],
        sessions: [makeSession({ costUsd: 6, tokens: 4000 })],
      }),
    },
    {
      name: "closed-only (no merges)",
      rows: makeRows({
        prs: [
          makePr({
            state: NormalizedPrState.Closed,
            mergedAt: null,
            closedAt: 100,
          }),
        ],
        sessions: [makeSession({ costUsd: 3, tokens: 900 })],
      }),
    },
    {
      name: "open/draft only (nothing decided)",
      rows: makeRows({
        prs: [
          makePr({
            state: NormalizedPrState.Open,
            mergedAt: null,
            observedAt: 100,
          }),
          makePr({
            state: NormalizedPrState.Draft,
            mergedAt: null,
            observedAt: 100,
          }),
        ],
      }),
    },
    {
      name: "enrichment lag (some merged PRs un-enriched)",
      rows: makeRows({
        prs: [
          makePr({ additions: 40, deletions: 0, enriched: true }),
          makePr({ additions: 60, deletions: 0, enriched: false }),
        ],
        sessions: [makeSession({ costUsd: 2, tokens: 8000 })],
      }),
    },
    {
      name: "sessions without cost/token telemetry",
      rows: makeRows({
        prs: [makePr({ state: NormalizedPrState.Merged, mergedAt: 100 })],
        sessions: [makeSession({ costUsd: null, tokens: null })],
      }),
    },
  ];
}

describe("SSOT invariant — numerator ⊆ denominator (merge rate)", () => {
  it.each(representativeFixtures())(
    "mergedCount ≤ decidedCount and mergeRate ∈ [0,100] for: $name",
    ({ rows }) => {
      const merged = kpiValue(rows, DeliveryKpiKey.MergedCount);
      const decided = kpiValue(rows, DeliveryKpiKey.DecidedCount);
      expect(isFiniteNumber(merged)).toBe(true);
      expect(isFiniteNumber(decided)).toBe(true);
      expect(merged as number).toBeLessThanOrEqual(decided as number);

      const rate = kpiValue(rows, DeliveryKpiKey.MergeRate);
      if (decided === 0) {
        expect(rate).toBeNull();
      } else {
        expect(isFiniteNumber(rate)).toBe(true);
        expect(rate as number).toBeGreaterThanOrEqual(0);
        expect(rate as number).toBeLessThanOrEqual(100);
      }
    }
  );

  it("mergeRate is null (not NaN/0) whenever decidedCount is 0", () => {
    const rows = makeRows({
      prs: [
        makePr({
          state: NormalizedPrState.Open,
          mergedAt: null,
          observedAt: 100,
        }),
      ],
    });
    expect(kpiValue(rows, DeliveryKpiKey.DecidedCount)).toBe(0);
    const rate = kpiValue(rows, DeliveryKpiKey.MergeRate);
    expect(rate).toBeNull();
    expect(Number.isNaN(rate as unknown as number)).toBe(false);
  });

  it("mergeRate never exceeds 100 even when every decided PR merged", () => {
    const rows = makeRows({
      prs: [
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
      ],
    });
    expect(kpiValue(rows, DeliveryKpiKey.MergeRate)).toBe(100);
  });
});

describe("SSOT invariant — derived-KPI round-trip consistency", () => {
  it("costPerMergedPr × mergedCount == cost (cost divisible by merged count)", () => {
    const rows = makeRows({
      prs: [
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
      ],
      sessions: [makeSession({ costUsd: 10, tokens: 0 })],
    });
    const cost = kpiValue(rows, DeliveryKpiKey.Cost);
    const merged = kpiValue(rows, DeliveryKpiKey.MergedCount);
    const perMerged = kpiValue(rows, DeliveryKpiKey.CostPerMergedPr);
    expect(perMerged).toBe(5);
    expect((perMerged as number) * (merged as number)).toBeCloseTo(
      cost as number,
      2
    );
  });

  it("tokensPerLoc × merged lines == tokens", () => {
    const rows = makeRows({
      prs: [makePr({ additions: 2000, deletions: 0 })],
      sessions: [makeSession({ costUsd: 0, tokens: 6000 })],
    });
    const tokens = kpiValue(rows, DeliveryKpiKey.SessionTokensTotal);
    const loc = kpiValue(rows, DeliveryKpiKey.Loc);
    const perLoc = kpiValue(rows, DeliveryKpiKey.TokensPerLoc);
    expect(perLoc).toBe(3);
    expect((perLoc as number) * (loc as number)).toBeCloseTo(
      tokens as number,
      1
    );
  });

  it("costPerMergedPr is null exactly when mergedCount is 0", () => {
    const noMerges = makeRows({
      prs: [
        makePr({
          state: NormalizedPrState.Closed,
          mergedAt: null,
          closedAt: 100,
        }),
      ],
      sessions: [makeSession({ costUsd: 10 })],
    });
    expect(kpiValue(noMerges, DeliveryKpiKey.MergedCount)).toBe(0);
    expect(kpiValue(noMerges, DeliveryKpiKey.CostPerMergedPr)).toBeNull();

    const withMerge = makeRows({
      prs: [makePr({ state: NormalizedPrState.Merged, mergedAt: 100 })],
      sessions: [makeSession({ costUsd: 10 })],
    });
    expect(kpiValue(withMerge, DeliveryKpiKey.CostPerMergedPr)).not.toBeNull();
  });

  it("tokensPerLoc is null exactly when loc is 0/absent", () => {
    const noLoc = makeRows({
      sessions: [makeSession({ tokens: 5000 })],
    });
    expect(kpiValue(noLoc, DeliveryKpiKey.Loc)).toBeNull();
    expect(kpiValue(noLoc, DeliveryKpiKey.TokensPerLoc)).toBeNull();

    const withLoc = makeRows({
      prs: [makePr({ additions: 1000, deletions: 0 })],
      sessions: [makeSession({ tokens: 5000 })],
    });
    expect(kpiValue(withLoc, DeliveryKpiKey.TokensPerLoc)).not.toBeNull();
  });

  it("derived KPIs divide by the RAW denominator, not the display-rounded one", () => {
    const rows = makeRows({
      prs: [makePr({ additions: 40, deletions: 0 })],
      sessions: [makeSession({ costUsd: 0.004, tokens: 8000 })],
    });
    expect(kpiValue(rows, DeliveryKpiKey.Cost)).toBe(0);
    expect(kpiValue(rows, DeliveryKpiKey.MergedLocPerDollar)).toBe(10_000);
    expect(kpiValue(rows, DeliveryKpiKey.Loc)).toBe(40);
    expect(kpiValue(rows, DeliveryKpiKey.TokensPerLoc)).toBe(200);
  });
});

describe("SSOT invariant — no double-count across relations/branches", () => {
  it("a PR is counted once in mergedCount and once in Loc regardless of branch fan-out", () => {
    const single = makeRows({
      prs: [makePr({ additions: 1000, deletions: 0, mergedAt: 100 })],
    });
    const withDupeBranches = makeRows({
      prs: [makePr({ additions: 1000, deletions: 0, mergedAt: 100 })],
      branches: [
        {
          status: NormalizedBranchStatus.Merged,
          additions: 1000,
          deletions: 0,
          startedAt: 90,
          settledAt: 100,
          hasPr: true,
        },
        {
          status: NormalizedBranchStatus.Merged,
          additions: 1000,
          deletions: 0,
          startedAt: 90,
          settledAt: 100,
          hasPr: true,
        },
      ],
    });
    expect(kpiValue(withDupeBranches, DeliveryKpiKey.MergedCount)).toBe(
      kpiValue(single, DeliveryKpiKey.MergedCount)
    );
    expect(kpiValue(withDupeBranches, DeliveryKpiKey.Loc)).toBe(
      kpiValue(single, DeliveryKpiKey.Loc)
    );
    expect(kpiValue(withDupeBranches, DeliveryKpiKey.MergedCount)).toBe(1);
    expect(kpiValue(withDupeBranches, DeliveryKpiKey.Loc)).toBe(1000);
  });

  it("decidedPrs (merged ∪ closed) never double-counts a single PR", () => {
    const rows = makeRows({
      prs: [
        makePr({
          state: NormalizedPrState.Merged,
          mergedAt: 100,
          closedAt: 120,
        }),
      ],
    });
    expect(kpiValue(rows, DeliveryKpiKey.MergedCount)).toBe(1);
    expect(kpiValue(rows, DeliveryKpiKey.DecidedCount)).toBe(1);
  });
});

describe("SSOT invariant — edge matrix (finiteness, no NaN/Infinity)", () => {
  it("empty window: every public KPI is null or a finite count, never NaN/Infinity", () => {
    const kpis = computeDeliveryKpis(makeRows());
    for (const kpi of Object.values(kpis)) {
      if (kpi.value !== null) {
        expect(Number.isFinite(kpi.value)).toBe(true);
      }
    }
    expect(kpis[DeliveryKpiKey.MergedCount]?.value).toBe(0);
    expect(kpis[DeliveryKpiKey.CapturedPrCount]?.value).toBe(0);
    expect(kpis[DeliveryKpiKey.Loc]?.value).toBeNull();
    expect(kpis[DeliveryKpiKey.MergeRate]?.value).toBeNull();
    expect(kpis[DeliveryKpiKey.CostPerMergedPr]?.value).toBeNull();
    expect(kpis[DeliveryKpiKey.TokensPerLoc]?.value).toBeNull();
  });

  it("single PR: counts are 1 and every value is finite or null", () => {
    const rows = makeRows({
      prs: [makePr({ additions: 100, deletions: 0, mergedAt: 100 })],
      sessions: [makeSession({ costUsd: 4, tokens: 2000 })],
    });
    const { values } = computeDeliveryKpiResult(rows);
    for (const value of values.values()) {
      if (value !== null) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
    expect(values.get(DeliveryKpiKey.MergedCount)).toBe(1);
    expect(values.get(DeliveryKpiKey.CapturedPrCount)).toBe(1);
  });

  it("multi-PR branch: aggregates stay finite and consistent across many PRs", () => {
    const prs = Array.from({ length: 5 }, (_, i) =>
      makePr({
        state: NormalizedPrState.Merged,
        mergedAt: 100 + i,
        additions: 200,
        deletions: 0,
      })
    );
    const rows = makeRows({
      prs,
      sessions: [makeSession({ costUsd: 25, tokens: 10_000 })],
    });
    const { values } = computeDeliveryKpiResult(rows);
    for (const value of values.values()) {
      if (value !== null) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
    expect(values.get(DeliveryKpiKey.MergedCount)).toBe(5);
    expect(values.get(DeliveryKpiKey.Loc)).toBe(1000);
    expect(values.get(DeliveryKpiKey.MergeRate)).toBe(100);
    expect(values.get(DeliveryKpiKey.CostPerMergedPr)).toBe(5);
  });
});

describe("SSOT invariant — registry completeness", () => {
  it("every DeliveryKpiKey has exactly one registry entry", () => {
    const registryKeys = DELIVERY_KPI_REGISTRY.map((def) => def.key);
    expect(new Set(registryKeys).size).toBe(registryKeys.length);
    const declared = new Set<DeliveryKpiKey>(Object.values(DeliveryKpiKey));
    expect(new Set(registryKeys)).toEqual(declared);
  });

  it("every derived KPI's numerator/denominator resolve to a BASE (non-derived) entry", () => {
    const byKey = new Map<DeliveryKpiKey, DeliveryKpiDefinition>(
      DELIVERY_KPI_REGISTRY.map((def) => [def.key, def])
    );
    const derived = DELIVERY_KPI_REGISTRY.filter(
      (def) => def.source === "derived"
    );
    expect(derived.length).toBeGreaterThan(0);
    for (const def of derived) {
      if (def.source !== "derived") {
        continue;
      }
      for (const refKey of [
        def.derived.numeratorKpi,
        def.derived.denominatorKpi,
      ]) {
        const ref = byKey.get(refKey);
        expect(ref).toBeDefined();
        expect(ref?.source).not.toBe("derived");
      }
    }
  });

  it("every public KPI computed from empty rows carries full display metadata", () => {
    const kpis = computeDeliveryKpis(makeRows());
    for (const kpi of Object.values(kpis)) {
      expect(typeof kpi.label).toBe("string");
      expect(kpi.label.length).toBeGreaterThan(0);
      expect(typeof kpi.help).toBe("string");
      expect(typeof kpi.format).toBe("string");
    }
  });
});

describe("FEA-3118 invariant — derived KPIs equal their declared base ratio", () => {
  it("MergeRate === round0(MergedCount / DecidedCount * 100)", () => {
    const rows = makeRows({
      prs: [
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({
          state: NormalizedPrState.Closed,
          mergedAt: null,
          closedAt: 100,
        }),
        makePr({ state: NormalizedPrState.Open, mergedAt: null }),
      ],
    });
    const r = computeDeliveryKpiResult(rows);
    const merged = raw(r, DeliveryKpiKey.MergedCount);
    const decided = raw(r, DeliveryKpiKey.DecidedCount);
    expect(merged).toBe(3);
    expect(decided).toBe(4);
    expect(raw(r, DeliveryKpiKey.MergeRate)).toBe(
      round((merged! / decided!) * 100, 0)
    );
  });

  it("CostPerMergedPr === round2(Cost / MergedCount)", () => {
    const rows = makeRows({
      prs: [
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
      ],
      sessions: [makeSession({ costUsd: 10 }), makeSession({ costUsd: 20 })],
    });
    const r = computeDeliveryKpiResult(rows);
    const cost = raw(r, DeliveryKpiKey.Cost);
    const merged = raw(r, DeliveryKpiKey.MergedCount);
    expect(cost).toBe(30);
    expect(merged).toBe(4);
    expect(raw(r, DeliveryKpiKey.CostPerMergedPr)).toBe(
      round(cost! / merged!, 2)
    );
  });
});

describe("FEA-3118 invariant — conservation (parts sum to the total)", () => {
  it("Cost === Σ session.costUsd over sessions in window", () => {
    const sessions = [
      makeSession({ costUsd: 1.25 }),
      makeSession({ costUsd: 2.5 }),
      makeSession({ costUsd: 0.25 }),
    ];
    const rows = makeRows({ sessions });
    const r = computeDeliveryKpiResult(rows);
    const expected = round(
      sessions.reduce((s, x) => s + (x.costUsd ?? 0), 0),
      2
    );
    expect(raw(r, DeliveryKpiKey.Cost)).toBe(expected);
  });

  it("Loc === Σ linesGross(merged PRs), unscaled", () => {
    const prs = [
      makePr({ additions: 500, deletions: 250, mergedAt: 100 }),
      makePr({ additions: 300, deletions: 0, mergedAt: 100 }),
      makePr({ additions: 200, deletions: 0, mergedAt: 100 }),
    ];
    const rows = makeRows({ prs });
    const r = computeDeliveryKpiResult(rows);
    const grossSum = prs.reduce(
      (s, p) => s + (p.additions ?? 0) + (p.deletions ?? 0),
      0
    );
    expect(raw(r, DeliveryKpiKey.Loc)).toBe(grossSum);
  });

  it("MergedCount and DecidedCount equal the raw state counts", () => {
    const rows = makeRows({
      prs: [
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({
          state: NormalizedPrState.Closed,
          mergedAt: null,
          closedAt: 100,
        }),
        makePr({ state: NormalizedPrState.Open, mergedAt: null }),
      ],
    });
    const r = computeDeliveryKpiResult(rows);
    expect(raw(r, DeliveryKpiKey.MergedCount)).toBe(2);
    expect(raw(r, DeliveryKpiKey.DecidedCount)).toBe(3);
    expect(raw(r, DeliveryKpiKey.CapturedPrCount)).toBe(4);
  });
});

describe("FEA-3118 invariant — enrichment policy holds jointly", () => {
  it("an un-enriched (unmeasured) merged PR folds as 0 into Loc and is excluded from PrSize", () => {
    const enrichedOnly = makeRows({
      prs: [
        makePr({ additions: 100, deletions: 0, enriched: true, mergedAt: 100 }),
        makePr({ additions: 300, deletions: 0, enriched: true, mergedAt: 100 }),
      ],
    });
    const withUnenriched = makeRows({
      prs: [
        makePr({ additions: 100, deletions: 0, enriched: true, mergedAt: 100 }),
        makePr({ additions: 300, deletions: 0, enriched: true, mergedAt: 100 }),
        makePr({
          additions: null,
          deletions: null,
          enriched: false,
          mergedAt: 100,
        }),
      ],
    });
    const a = computeDeliveryKpis(enrichedOnly);
    const b = computeDeliveryKpis(withUnenriched);

    expect(b[DeliveryKpiKey.Loc]?.value).toBe(a[DeliveryKpiKey.Loc]?.value);
    expect(b[DeliveryKpiKey.PrSize]?.value).toBe(
      a[DeliveryKpiKey.PrSize]?.value
    );
    expect(b[DeliveryKpiKey.PrSize]?.value).toBe(200);
  });
});

describe("FEA-3118 invariant — null-vs-zero policy (— vs 0)", () => {
  it("empty window: counts are 0, ratios/median are null (never a fabricated 0)", () => {
    const r = computeDeliveryKpiResult(makeRows({}));
    expect(raw(r, DeliveryKpiKey.MergedCount)).toBe(0);
    expect(raw(r, DeliveryKpiKey.CapturedPrCount)).toBe(0);
    expect(raw(r, DeliveryKpiKey.MergeRate)).toBeNull();
    expect(raw(r, DeliveryKpiKey.CostPerMergedPr)).toBeNull();
    expect(raw(r, DeliveryKpiKey.PrSize)).toBeNull();
  });

  it("single merged PR: PrSize equals that PR's gross line total", () => {
    const rows = makeRows({
      prs: [
        makePr({ additions: 42, deletions: 8, enriched: true, mergedAt: 100 }),
      ],
    });
    expect(computeDeliveryKpis(rows)[DeliveryKpiKey.PrSize]?.value).toBe(50);
  });
});

describe("FEA-3151 cross-surface parity — cloud merge rate == SSOT merge rate", () => {
  it("cloud merge rate (from counts) equals the SSOT decided-denominator MergeRate", () => {
    const rows = makeRows({
      prs: [
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({ state: NormalizedPrState.Merged, mergedAt: 100 }),
        makePr({
          state: NormalizedPrState.Closed,
          mergedAt: null,
          closedAt: 100,
        }),
        makePr({ state: NormalizedPrState.Open, mergedAt: null }),
      ],
    });
    const r = computeDeliveryKpiResult(rows);
    const merged = raw(r, DeliveryKpiKey.MergedCount)!;
    const decided = raw(r, DeliveryKpiKey.DecidedCount)!;
    const closed = decided - merged;

    const ssotRate = raw(r, DeliveryKpiKey.MergeRate);
    const cloudRate = ssotMergeRateFromCounts(merged, closed);

    expect(ssotRate).toBe(round((merged / decided) * 100, 0));
    expect(cloudRate).toBe(ssotRate);
  });

  it("cloud merge rate is null (unavailable) when there is no decided cohort", () => {
    expect(ssotMergeRateFromCounts(0, 0)).toBeNull();
  });
});
