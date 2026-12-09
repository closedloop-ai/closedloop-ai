import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings,
      values,
    }),
    join: (values: unknown[]) => ({ values }),
  },
  withDb: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { log } from "@repo/observability/log";
import {
  type FakeAggregateQuery,
  type FakeBaselineSum,
  type FakeCountQuery,
  makeFakeDb,
  ORG,
  row,
} from "@/__tests__/support/agent-components/cohort-performance.test-db";
import {
  CORRUPT_COHORT_METRIC_EVENT,
  CohortMetricScope,
} from "../cohort-metric-integrity";
import { computeCohortPerformance } from "../cohort-performance";

const PRICED_BASELINE: FakeBaselineSum = {
  linesAdded: 2000,
  linesRemoved: 0,
  estimatedCost: 2,
  inputTokens: 2000n,
  outputTokens: 2000n,
};

describe("ISS-9751 cohort LOC/$ spans one population", () => {
  beforeEach(() => vi.clearAllMocks());

  it("publishes no ratio when one cohort session is unpriced", async () => {
    const db = makeFakeDb({
      cohortRows: [
        row({ id: "s1", loc: 4000, cost: 2, tokens: 4000 }),
        row({ id: "s2", loc: 4000, cost: null, tokens: 4000 }),
      ],
      baselineSum: PRICED_BASELINE,
    });

    const result = await computeCohortPerformance(db, ORG, ["s1", "s2"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBeNull();
    expect(result.tokenEfficiencyDelta).not.toBeNull();
  });

  it("publishes the ratio when every cohort session is priced", async () => {
    const db = makeFakeDb({
      cohortRows: [
        row({ id: "s1", loc: 4000, cost: 2, tokens: 4000 }),
        row({ id: "s2", loc: 4000, cost: 2, tokens: 4000 }),
      ],
      baselineSum: PRICED_BASELINE,
    });

    const result = await computeCohortPerformance(db, ORG, ["s1", "s2"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBe(100);
  });

  it("treats a negative stored cost as unpriced, not as a discount", async () => {
    const db = makeFakeDb({
      cohortRows: [
        row({ id: "s1", loc: 4000, cost: 2, tokens: 4000 }),
        row({ id: "s2", loc: 4000, cost: -1, tokens: 4000 }),
      ],
      baselineSum: PRICED_BASELINE,
    });

    const result = await computeCohortPerformance(db, ORG, ["s1", "s2"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBeNull();
  });

  it("publishes no ratio when the cohort's lines were never measured", async () => {
    const db = makeFakeDb({
      cohortRows: [row({ id: "s1", loc: null, cost: 2, tokens: 4000 })],
      baselineSum: PRICED_BASELINE,
    });

    const result = await computeCohortPerformance(db, ORG, ["s1"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBeNull();
  });

  it("treats one present count and one null count as unmeasured", async () => {
    const db = makeFakeDb({
      cohortRows: [
        row({ id: "s1", loc: 0, locRemoved: null, cost: 2, tokens: 4000 }),
      ],
      baselineSum: PRICED_BASELINE,
    });

    const result = await computeCohortPerformance(db, ORG, ["s1"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBeNull();
  });

  it("renders a verified zero rather than hiding it", async () => {
    const db = makeFakeDb({
      cohortRows: [row({ id: "s1", loc: 0, cost: 2, tokens: 4000 })],
      baselineSum: PRICED_BASELINE,
    });

    const result = await computeCohortPerformance(db, ORG, ["s1"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBe(-100);
  });

  it("still publishes when a positive fold contains an unmeasured row", async () => {
    const db = makeFakeDb({
      cohortRows: [
        row({ id: "s1", loc: 8000, cost: 2, tokens: 4000 }),
        row({ id: "s2", loc: null, cost: 2, tokens: 4000 }),
      ],
      baselineSum: PRICED_BASELINE,
    });

    const result = await computeCohortPerformance(db, ORG, ["s1", "s2"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBe(100);
  });

  it("publishes no ratio when a baseline session is unpriced", async () => {
    const db = makeFakeDb({
      cohortRows: [row({ id: "s1", loc: 4000, cost: 2, tokens: 4000 })],
      baselineSum: PRICED_BASELINE,
      baselineCostCoverage: { rowCount: 3, pricedRows: 2 },
    });

    const result = await computeCohortPerformance(db, ORG, ["s1"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBeNull();
    expect(result.tokenEfficiencyDelta).not.toBeNull();
  });

  it("publishes no ratio when a baseline cost is negative", async () => {
    const db = makeFakeDb({
      cohortRows: [row({ id: "s1", loc: 4000, cost: 2, tokens: 4000 })],
      baselineSum: PRICED_BASELINE,
      baselineCostCoverage: {
        rowCount: 3,
        pricedRows: 3,
        minimumEstimatedCost: -1,
      },
    });

    const result = await computeCohortPerformance(db, ORG, ["s1"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBeNull();
  });

  it("keeps the baseline coverage verdict on the cost aggregate's own snapshot", async () => {
    const countQueries: FakeCountQuery[] = [];
    const db = makeFakeDb({
      cohortRows: [row({ id: "s1", loc: 4000, cost: 2, tokens: 4000 })],
      baselineSum: PRICED_BASELINE,
      baselineCostCoverage: { rowCount: 3, pricedRows: 2 },
      racingUnpricedCount: 0,
      countQueries,
    });

    const result = await computeCohortPerformance(db, ORG, ["s1"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBeNull();
    expect(countQueries).toEqual([]);
  });

  it("reads the baseline coverage counters over the same scope as the cost sum", async () => {
    const aggregateQueries: FakeAggregateQuery[] = [];
    const db = makeFakeDb({
      cohortRows: [
        row({ id: "s1", loc: 4000, cost: 2, tokens: 4000, startedAt: 1000 }),
        row({ id: "s2", loc: 4000, cost: 2, tokens: 4000, startedAt: 5000 }),
      ],
      baselineSum: PRICED_BASELINE,
      aggregateQueries,
    });

    await computeCohortPerformance(db, ORG, ["s1", "s2"], {
      cohortSampled: false,
    });

    const costAggregate = aggregateQueries.find((args) => !args.where?.OR);
    expect(costAggregate?._sum?.estimatedCost).toBe(true);
    expect(costAggregate?._count).toEqual({ _all: true, estimatedCost: true });
    expect(costAggregate?._min).toEqual({ estimatedCost: true });
  });

  it("publishes no ratio when a cohort line count is negative", async () => {
    const db = makeFakeDb({
      cohortRows: [row({ id: "s1", loc: -500, cost: 2, tokens: 4000 })],
      baselineSum: PRICED_BASELINE,
    });

    const result = await computeCohortPerformance(db, ORG, ["s1"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBeNull();
  });

  it("rejects a negative line count even when the fold is positive", async () => {
    const db = makeFakeDb({
      cohortRows: [
        row({ id: "s1", loc: 8000, cost: 2, tokens: 4000 }),
        row({ id: "s2", loc: -500, cost: 2, tokens: 4000 }),
      ],
      baselineSum: PRICED_BASELINE,
    });

    const result = await computeCohortPerformance(db, ORG, ["s1", "s2"], {
      cohortSampled: false,
    });

    expect(result.locDelta).toBeNull();
  });

  it("raises the monitored event for a corrupt cohort cost", async () => {
    const db = makeFakeDb({
      cohortRows: [
        row({ id: "s1", loc: 4000, cost: 2, tokens: 4000 }),
        row({ id: "s2", loc: 4000, cost: -1.5, tokens: 4000 }),
      ],
      baselineSum: PRICED_BASELINE,
    });

    await computeCohortPerformance(db, ORG, ["s1", "s2"], {
      cohortSampled: false,
    });

    expect(log.error).toHaveBeenCalledWith(
      CORRUPT_COHORT_METRIC_EVENT,
      expect.objectContaining({
        minimumCostUsd: -1.5,
        negativeCostRows: 1,
        organizationId: ORG,
        rowCount: 2,
        scope: CohortMetricScope.Cohort,
      })
    );
  });

  it("raises the monitored event for a corrupt cohort line count", async () => {
    const db = makeFakeDb({
      cohortRows: [row({ id: "s1", loc: -500, cost: 2, tokens: 4000 })],
      baselineSum: PRICED_BASELINE,
    });

    await computeCohortPerformance(db, ORG, ["s1"], { cohortSampled: false });

    expect(log.error).toHaveBeenCalledWith(
      CORRUPT_COHORT_METRIC_EVENT,
      expect.objectContaining({
        negativeLocRows: 1,
        scope: CohortMetricScope.Cohort,
      })
    );
  });

  it("raises the monitored event for a corrupt baseline cost", async () => {
    const db = makeFakeDb({
      cohortRows: [row({ id: "s1", loc: 4000, cost: 2, tokens: 4000 })],
      baselineSum: PRICED_BASELINE,
      baselineCostCoverage: {
        rowCount: 4,
        pricedRows: 4,
        minimumEstimatedCost: -0.25,
      },
    });

    await computeCohortPerformance(db, ORG, ["s1"], { cohortSampled: false });

    expect(log.error).toHaveBeenCalledWith(
      CORRUPT_COHORT_METRIC_EVENT,
      expect.objectContaining({
        minimumCostUsd: -0.25,
        negativeCostRows: null,
        rowCount: 4,
        scope: CohortMetricScope.Baseline,
      })
    );
  });

  it("stays silent when nothing corrupt was read", async () => {
    const db = makeFakeDb({
      cohortRows: [row({ id: "s1", loc: 4000, cost: 2, tokens: 4000 })],
      baselineSum: PRICED_BASELINE,
      baselineCostCoverage: { rowCount: 3, pricedRows: 3 },
    });

    await computeCohortPerformance(db, ORG, ["s1"], { cohortSampled: false });

    expect(log.error).not.toHaveBeenCalledWith(
      CORRUPT_COHORT_METRIC_EVENT,
      expect.anything()
    );
  });
});
