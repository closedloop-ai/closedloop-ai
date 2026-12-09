import { KpiDeltaBasis, type KpiStat } from "@closedloop-ai/loops-api/insights";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () =>
  (await import("@/__tests__/support/insights/service.test-db")).databaseMock()
);

import { withDb } from "@repo/database";
import { makeFakeDb, ORG } from "@/__tests__/support/insights/service.test-db";
import { insightsService } from "./service";
import { resolvePeriodRange } from "./service/period";

const USER = "user-1";
const ORG_CTX = { organizationId: ORG, userId: USER, scope: InsightsScope.Org };
const NOW = new Date("2026-06-09T12:00:00.000Z");

const DELIVERY_COMPARED_KEYS = [
  "cost",
  "merge-rate",
  "merged",
  "mergedCount",
  "pr-size",
];
const UTILIZATION_COMPARED_KEYS = ["events", "runtime", "sessions"];
const AGENTS_COMPARED_KEYS = [
  "cache-tokens",
  "input-tokens",
  "output-tokens",
  "tokens",
  "tool-runs",
];

const DELIVERY_NOT_COMPUTED_KEYS = ["kloc"];

function comparedKeys(kpis: KpiStat[]): string[] {
  return kpis
    .filter((stat) => stat.deltaBasis === KpiDeltaBasis.Computed)
    .map((stat) => stat.key)
    .sort();
}

function installEmptyDb(): void {
  const { db } = makeFakeDb({ counts: () => 0 });
  vi.mocked(withDb).mockReset();
  vi.mocked(withDb).mockImplementation((cb) =>
    Promise.resolve(cb(db as never))
  );
}

describe("cloud insights producer: per-KPI deltaBasis", () => {
  it("marks exactly the delivery KPIs it computes a prior window for", async () => {
    installEmptyDb();

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(comparedKeys(result.kpis)).toEqual(DELIVERY_COMPARED_KEYS);
  });

  it("marks KLOC as never compared, not as a thin date range", async () => {
    installEmptyDb();

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    for (const key of DELIVERY_NOT_COMPUTED_KEYS) {
      const stat = result.kpis.find((candidate) => candidate.key === key);
      expect(stat?.deltaBasis).toBe(KpiDeltaBasis.NotComputed);
    }
  });

  it("marks exactly the utilization KPIs it computes a prior window for", async () => {
    installEmptyDb();

    const result = await insightsService.getUtilization(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(comparedKeys(result.kpis)).toEqual(UTILIZATION_COMPARED_KEYS);
  });

  it("marks exactly the agents KPIs it computes a prior window for", async () => {
    installEmptyDb();

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(comparedKeys(result.kpis)).toEqual(AGENTS_COMPARED_KEYS);
  });

  it("stamps a basis on every emitted KPI so none can inherit the range-blaming default", async () => {
    installEmptyDb();

    const results = [
      await insightsService.getDelivery(ORG_CTX, InsightsPeriod.Quarter, NOW),
      await insightsService.getUtilization(
        ORG_CTX,
        InsightsPeriod.Quarter,
        NOW
      ),
      await insightsService.getAgents(ORG_CTX, InsightsPeriod.Quarter, NOW),
    ];

    const bases = results.flatMap((result) =>
      result.kpis.map((stat) => stat.deltaBasis)
    );
    expect(bases.length).toBeGreaterThan(0);
    for (const basis of bases) {
      expect([KpiDeltaBasis.Computed, KpiDeltaBasis.NotComputed]).toContain(
        basis
      );
    }
  });
});

describe("cloud insights producer: prior-window values (ISS-14528)", () => {
  const PRIOR_TOKEN_SUMS = {
    inputTokens: 100,
    outputTokens: 100,
    cacheReadTokens: 10,
    cacheWriteTokens: 10,
  };

  function installTokenDb(): void {
    const { db } = makeFakeDb({
      counts: () => 0,
      tokenUsage: [
        {
          model: "opus",
          inputTokens: 300,
          outputTokens: 100,
          cacheReadTokens: 45,
          cacheWriteTokens: 5,
          estimatedCost: 1.5,
        },
      ],
    });
    const currentStart = resolvePeriodRange(InsightsPeriod.Quarter, NOW).start;
    const tokenUsage = (db as TokenUsageFake).agentSessionTokenUsage;
    const currentAggregate = tokenUsage.aggregate;
    tokenUsage.aggregate = (args) => {
      const end = args.where?.session?.sessionStartedAt?.lte;
      return end && end <= currentStart
        ? Promise.resolve({ _sum: PRIOR_TOKEN_SUMS })
        : currentAggregate(args);
    };
    vi.mocked(withDb).mockReset();
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(cb(db as never))
    );
  }

  it("compares each token tile against the prior window's own fold", async () => {
    installTokenDb();

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const deltaFor = (key: string) =>
      result.kpis.find((stat) => stat.key === key)?.deltaPct;
    expect(deltaFor("tokens")).toBe(100);
    expect(deltaFor("input-tokens")).toBe(200);
    expect(deltaFor("output-tokens")).toBe(0);
    expect(deltaFor("cache-tokens")).toBe(150);
  });

  it("states no delta on an all-time range, which has no prior window", async () => {
    installTokenDb();

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.All,
      NOW
    );

    expect(
      result.kpis.find((stat) => stat.key === "tokens")?.deltaPct
    ).toBeNull();
  });
});

type TokenAggregateArgs = {
  where?: { session?: { sessionStartedAt?: { lte?: Date } } };
};

type TokenUsageFake = {
  agentSessionTokenUsage: {
    aggregate: (args: TokenAggregateArgs) => Promise<unknown>;
  };
};
