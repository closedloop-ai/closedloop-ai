import { foldUsageComparison } from "@repo/api/src/utils/session-usage-comparison";
import { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import {
  answerSessionSummaryStatement,
  SessionSummaryStatement,
  sessionSummaryStatementOf,
} from "@/__tests__/support/agent-sessions/session-summary-sql.test-mocks";
import type { SessionUsageInput } from "./records";

const priorCohortInputs: SessionUsageInput[] = [];

vi.mock("./session-summary-cohort", () => ({
  compileSessionSummaryCohorts: vi.fn((input: SessionUsageInput) => {
    priorCohortInputs.push(input);
    const cohort = {
      fromSql: Prisma.sql`session_detail sd JOIN artifacts a ON a.id = sd.artifact_id`,
      whereSql: Prisma.sql`TRUE`,
      idSql: Prisma.sql`SELECT sd.artifact_id AS id FROM session_detail sd`,
    };
    return Promise.resolve({ cohort, excluding: () => cohort });
  }),
}));

let priorCostSplit = {
  totalEstimatedCost: 40,
  subscriptionEstimatedCost: 0,
  apiEstimatedCost: 40,
  meteredEstimatedCost: 100,
  unknownEstimatedCost: 0,
};
vi.mock("./usage-cost-split", () => ({
  splitSessionCost: vi.fn(() => priorCostSplit),
}));

let priorAggregate = {
  _count: { _all: 100 },
  _sum: {
    inputTokens: 150,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  },
};
const priorQueryRaw = vi.fn((sql: unknown) =>
  Promise.resolve(
    answerSessionSummaryStatement({ totals: priorAggregate }, sql)
  )
);
vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

const emitTelemetryMetric = vi.fn();
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: (metric: unknown) => emitTelemetryMetric(metric),
}));

const { readPriorUsageFigures } = await import("./usage-comparison");

async function computeUsageComparison(args: {
  input: SessionUsageInput;
  priorWindow: { startDate: string; endDate: string };
  current: typeof CURRENT_FIGURES;
  priorMergedPrCount: number | null;
}) {
  const prior = await readPriorUsageFigures({
    input: args.input,
    priorWindow: args.priorWindow,
  });
  return foldUsageComparison({ ...args, prior });
}

const CURRENT_START = "2026-07-08T00:00:00.000Z";
const CURRENT_END = "2026-07-14T23:59:59.999Z";

function usageInput(
  filters: Partial<SessionUsageInput["filters"]>
): SessionUsageInput {
  return {
    organizationId: "org-1",
    filters: filters as SessionUsageInput["filters"],
  };
}

const CURRENT_FIGURES = {
  totalSessions: 120,
  totalTokens: 300,
  meteredEstimatedCost: 90,
  apiEstimatedCost: 50,
  totalEstimatedCost: 260,
  mergedPrCount: 6 as number | null,
};

beforeEach(() => {
  priorCohortInputs.length = 0;
  priorQueryRaw.mockClear();
  mocks.withDb.mockImplementation((run: (db: unknown) => unknown) =>
    run({ $queryRaw: priorQueryRaw })
  );
  priorAggregate = {
    _count: { _all: 100 },
    _sum: {
      inputTokens: 150,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
  };
  priorCostSplit = {
    totalEstimatedCost: 40,
    subscriptionEstimatedCost: 0,
    apiEstimatedCost: 40,
    meteredEstimatedCost: 100,
    unknownEstimatedCost: 0,
  };
});

describe("computeUsageComparison (ISS-5809)", () => {
  const priorWindow = {
    startDate: "2026-07-01T00:00:00.000Z",
    endDate: "2026-07-07T23:59:59.999Z",
  };

  it("emits the percent movement for every comparable card", async () => {
    const comparison = await computeUsageComparison({
      input: usageInput({ startDate: CURRENT_START, endDate: CURRENT_END }),
      priorWindow,
      current: CURRENT_FIGURES,
      priorMergedPrCount: 5,
    });

    expect(comparison.deltas).toEqual({
      sessions: 20,
      tokens: 50,
      meteredCost: -10,
      apiCost: 25,
      totalCost: 550,
      prsShipped: 20,
    });
    expect(comparison.priorStartDate).toBe(priorWindow.startDate);
    expect(comparison.priorEndDate).toBe(priorWindow.endDate);
  });

  it("grades the total delta on subscription-inclusive cost, not the API bucket", async () => {
    priorCostSplit = {
      totalEstimatedCost: 200,
      subscriptionEstimatedCost: 160,
      apiEstimatedCost: 40,
      meteredEstimatedCost: 100,
      unknownEstimatedCost: 0,
    };
    const comparison = await computeUsageComparison({
      input: usageInput({ startDate: CURRENT_START, endDate: CURRENT_END }),
      priorWindow,
      current: CURRENT_FIGURES,
      priorMergedPrCount: 5,
    });
    expect(comparison.deltas.totalCost).toBe(30);
    expect(comparison.deltas.apiCost).toBe(25);
    expect(comparison.deltas.totalCost).not.toBe(comparison.deltas.apiCost);
  });

  it("omits the total delta when the prior total is zero", async () => {
    priorCostSplit = {
      totalEstimatedCost: 0,
      subscriptionEstimatedCost: 0,
      apiEstimatedCost: 0,
      meteredEstimatedCost: 0,
      unknownEstimatedCost: 0,
    };
    const comparison = await computeUsageComparison({
      input: usageInput({ startDate: CURRENT_START, endDate: CURRENT_END }),
      priorWindow,
      current: CURRENT_FIGURES,
      priorMergedPrCount: 5,
    });
    expect(comparison.deltas.totalCost).toBeUndefined();
    expect("totalCost" in comparison.deltas).toBe(false);
  });

  it("sums all four token counters into the prior baseline", async () => {
    priorAggregate = {
      _count: { _all: 100 },
      _sum: {
        inputTokens: 150,
        outputTokens: 50,
        cacheReadTokens: 700,
        cacheWriteTokens: 100,
      },
    };

    const comparison = await computeUsageComparison({
      input: usageInput({ startDate: CURRENT_START, endDate: CURRENT_END }),
      priorWindow,
      current: { ...CURRENT_FIGURES, totalTokens: 1000 },
      priorMergedPrCount: 5,
    });

    expect(comparison.deltas.tokens).toBe(0);
  });

  it("asks the prior totals statement for the cache columns it sums", async () => {
    await computeUsageComparison({
      input: usageInput({ startDate: CURRENT_START, endDate: CURRENT_END }),
      priorWindow,
      current: CURRENT_FIGURES,
      priorMergedPrCount: 5,
    });

    const totalsStatements = priorQueryRaw.mock.calls
      .map(([sql]) => sql)
      .filter(
        (sql) =>
          sessionSummaryStatementOf(sql) === SessionSummaryStatement.Totals
      );
    expect(totalsStatements).toHaveLength(1);
    for (const column of PRIOR_TOKEN_SUM_COLUMNS) {
      expect(totalsStatements[0]).toMatchObject({
        sql: expect.stringContaining(column),
      });
    }
  });

  it("resolves the PRIOR window's own cohort, carrying every other facet", async () => {
    await computeUsageComparison({
      input: usageInput({
        startDate: CURRENT_START,
        endDate: CURRENT_END,
        harness: "claude",
        costBuckets: ["gt_100"],
      }),
      priorWindow,
      current: CURRENT_FIGURES,
      priorMergedPrCount: 5,
    });

    const resolved = priorCohortInputs.at(-1);
    expect(resolved?.filters.startDate).toBe(priorWindow.startDate);
    expect(resolved?.filters.endDate).toBe(priorWindow.endDate);
    expect(resolved?.filters.harness).toBe("claude");
    expect(resolved?.filters.costBuckets).toEqual(["gt_100"]);
  });

  it("omits PRs Shipped when either side has no count — null is not a baseline", async () => {
    const absentPrior = await computeUsageComparison({
      input: usageInput({ startDate: CURRENT_START, endDate: CURRENT_END }),
      priorWindow,
      current: CURRENT_FIGURES,
      priorMergedPrCount: null,
    });
    expect(absentPrior.deltas.prsShipped).toBeUndefined();
    expect("prsShipped" in absentPrior.deltas).toBe(false);

    const absentCurrent = await computeUsageComparison({
      input: usageInput({ startDate: CURRENT_START, endDate: CURRENT_END }),
      priorWindow,
      current: { ...CURRENT_FIGURES, mergedPrCount: null },
      priorMergedPrCount: 5,
    });
    expect(absentCurrent.deltas.prsShipped).toBeUndefined();
    expect(absentCurrent.deltas.sessions).toBe(20);
  });

  it("omits a card whose prior base is too near zero to divide by", async () => {
    priorAggregate = {
      _count: { _all: 0 },
      _sum: {
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 40,
        cacheWriteTokens: 10,
      },
    };

    const comparison = await computeUsageComparison({
      input: usageInput({ startDate: CURRENT_START, endDate: CURRENT_END }),
      priorWindow,
      current: CURRENT_FIGURES,
      priorMergedPrCount: 5,
    });

    expect(comparison.deltas.sessions).toBeUndefined();
    expect(comparison.deltas.tokens).toBe(50);
  });
});

const PRIOR_TOKEN_SUM_COLUMNS = [
  'sum(sd.input_tokens) AS "inputTokens"',
  'sum(sd.output_tokens) AS "outputTokens"',
  'sum(sd.cache_read_tokens) AS "cacheReadTokens"',
  'sum(sd.cache_write_tokens) AS "cacheWriteTokens"',
] as const;
