import { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import { log } from "@repo/observability/log";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAgentSessionDbMock,
  composedSqlOf,
  deliveryReadAnswers,
  installDb,
  SessionReadStatement,
  sessionReadStatementOf,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import {
  answerSessionSummaryStatement,
  SessionSummaryStatement,
  type SessionSummaryTotalsFixture,
  sessionSummaryStatementOf,
} from "@/__tests__/support/agent-sessions/session-summary-sql.test-mocks";
import { usageOwnerGroupMocks } from "@/__tests__/support/agent-sessions/usage-owner-groups.test-mocks";
import {
  EmissionRollupCause,
  FIXED_WINDOW_EMISSION_WINDOW_MS,
} from "@/lib/observability/fixed-window-emission-throttle";
import { agentSessionsService } from "../service";
import { SESSIONS_USAGE_COMPARISON_LATENCY_METRIC } from "./session-read-metrics";
import { usageComparisonLatencyThrottle } from "./usage-comparison";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const CURRENT_START = "2026-07-08T00:00:00.000Z";
const CURRENT_END = "2026-07-14T23:59:59.999Z";

function emptySums() {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCost: 0,
  };
}

function installTwoPeriodDb(
  overrides: Record<string, unknown> = {},
  otherStatements: (sql: unknown) => unknown[] | null = () => null
) {
  const queryRaw = periodTotalsQueryRaw(
    [
      () => ({
        _count: { _all: 10 },
        _sum: {
          ...emptySums(),
          inputTokens: 100,
          outputTokens: 100,
          cacheReadTokens: 400,
          cacheWriteTokens: 400,
        },
        _min: { sessionStartedAt: new Date(CURRENT_START) },
        _max: { sessionStartedAt: new Date(CURRENT_END) },
      }),
      () => ({
        _count: { _all: 5 },
        _sum: {
          inputTokens: 50,
          outputTokens: 50,
          cacheReadTokens: 200,
          cacheWriteTokens: 200,
        },
      }),
    ],
    otherStatements
  );
  installDb({
    sessionDetail: buildAgentSessionDbMock(),
    $queryRaw: queryRaw,
    computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    loop: { findMany: vi.fn().mockResolvedValue([]) },
    ...overrides,
  });
  return queryRaw;
}

function periodTotalsQueryRaw(
  periods: readonly (() => SessionSummaryTotalsFixture)[],
  otherStatements: (sql: unknown) => unknown[] | null = () => null
) {
  let totalsReads = 0;
  return vi.fn((sql: unknown) => {
    if (sessionSummaryStatementOf(sql) !== SessionSummaryStatement.Totals) {
      return Promise.resolve(
        otherStatements(sql) ?? answerSessionSummaryStatement({}, sql)
      );
    }
    const period = periods[totalsReads];
    totalsReads += 1;
    if (!period) {
      return Promise.reject(
        new Error(`unexpected totals statement #${totalsReads}`)
      );
    }
    try {
      return Promise.resolve(
        answerSessionSummaryStatement({ totals: period() }, sql)
      );
    } catch (error) {
      return Promise.reject(error);
    }
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function comparisonLatencySamples(): Record<string, unknown>[] {
  return mocks.emitTelemetryMetric.mock.calls
    .map(([metric]) => metric as Record<string, unknown>)
    .filter(
      (metric) => metric.metric === SESSIONS_USAGE_COMPARISON_LATENCY_METRIC
    );
}

const PRIOR_COMPARISON_FILTERS = {
  startDate: CURRENT_START,
  endDate: CURRENT_END,
  comparison: AgentSessionComparisonMode.Prior,
};

describe("agentSessionsService.getUsageSummary — period comparison (ISS-5809)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usageComparisonLatencyThrottle.clear();
  });

  it("OMITS the comparison entirely when the caller did not opt in", async () => {
    installTwoPeriodDb();

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: { startDate: CURRENT_START, endDate: CURRENT_END },
    });

    expect(summary.comparison).toBeUndefined();
    expect("comparison" in summary).toBe(false);
  });

  it("computes the comparison against the equal-width prior window when opted in", async () => {
    installTwoPeriodDb();

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {
        startDate: CURRENT_START,
        endDate: CURRENT_END,
        comparison: AgentSessionComparisonMode.Prior,
      },
    });

    expect(summary.comparison?.priorStartDate).toBe("2026-07-01T00:00:00.000Z");
    expect(summary.comparison?.priorEndDate).toBe("2026-07-07T23:59:59.999Z");
    expect(summary.comparison?.deltas.sessions).toBe(100);
    expect(summary.comparison?.deltas.tokens).toBe(100);
    expect(summary.comparison?.deltas.meteredCost).toBeUndefined();
    expect(summary.comparison?.deltas.prsShipped).toBeUndefined();
  });

  it("widens the merged-PR read to the prior window the comparison reports", async () => {
    const queryRaw = installTwoPeriodDb(
      {},
      deliveryReadAnswers({ linked: true })
    );

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: PRIOR_COMPARISON_FILTERS,
    });

    const mergedPrReads = queryRaw.mock.calls.flatMap(([sql]) => {
      const statement = composedSqlOf(sql);
      return statement &&
        sessionReadStatementOf(sql) === SessionReadStatement.DeliveryMergedPrIds
        ? [statement]
        : [];
    });
    expect(mergedPrReads).toHaveLength(1);
    const [mergedPrRead] = mergedPrReads;
    expect(mergedPrRead?.sql).toContain("p.merged_at IS NOT NULL");
    expect(boundValueAfter(mergedPrRead, "p.merged_at >= ")).toEqual(
      new Date(summary.comparison?.priorStartDate ?? Number.NaN)
    );
    expect(boundValueAfter(mergedPrRead, "p.merged_at <= ")).toEqual(
      new Date(CURRENT_END)
    );
  });

  it("omits the comparison on an unbounded range, which has no prior window", async () => {
    installTwoPeriodDb();

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: { comparison: AgentSessionComparisonMode.Prior },
    });

    expect(summary.comparison).toBeUndefined();
  });

  it("still answers with the current summary when the PRIOR read fails", async () => {
    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      $queryRaw: periodTotalsQueryRaw([
        () => ({
          _count: { _all: 10 },
          _sum: { ...emptySums(), inputTokens: 100, outputTokens: 100 },
          _min: { sessionStartedAt: new Date(CURRENT_START) },
          _max: { sessionStartedAt: new Date(CURRENT_END) },
        }),
        () => {
          throw new Error("statement timeout");
        },
      ]),
      computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      loop: { findMany: vi.fn().mockResolvedValue([]) },
    });
    const logError = vi.spyOn(log, "error").mockImplementation(() => undefined);

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {
        startDate: CURRENT_START,
        endDate: CURRENT_END,
        comparison: AgentSessionComparisonMode.Prior,
      },
    });

    expect(summary.totalSessions).toBe(10);
    expect(summary.totalInputTokens).toBe(100);
    expect(summary.totalOutputTokens).toBe(100);
    expect(summary.comparison).toBeUndefined();
    expect("comparison" in summary).toBe(false);
    expect(logError).toHaveBeenCalledWith(
      "Sessions usage prior-period comparison failed",
      expect.objectContaining({ organizationId: "org-1" })
    );
    expect(comparisonLatencySamples()).toHaveLength(0);
    logError.mockRestore();
  });
});

describe("the comparison read's cost (ISS-7422)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usageComparisonLatencyThrottle.clear();
  });

  it("issues the prior-period read while the other stage reads are still open", async () => {
    const heldOwners = deferred<unknown[]>();
    let ownerReadSettled = false;
    heldOwners.promise.then(() => {
      ownerReadSettled = true;
    });
    const priorAggregateIssued = deferred<void>();

    const owners = usageOwnerGroupMocks(
      [{ userId: "user-1", _count: { _all: 1 }, _sum: emptySums() }],
      {
        queryRaw: periodTotalsQueryRaw([
          () => ({
            _count: { _all: 10 },
            _sum: { ...emptySums(), inputTokens: 100, outputTokens: 100 },
            _min: { sessionStartedAt: new Date(CURRENT_START) },
            _max: { sessionStartedAt: new Date(CURRENT_END) },
          }),
          () => {
            priorAggregateIssued.resolve();
            return {
              _count: { _all: 5 },
              _sum: { ...emptySums(), inputTokens: 50, outputTokens: 50 },
            };
          },
        ]),
      }
    );

    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      $queryRaw: owners.queryRaw,
      computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn(() => heldOwners.promise) },
      loop: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const summaryPromise = agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: PRIOR_COMPARISON_FILTERS,
    });

    await priorAggregateIssued.promise;
    expect(ownerReadSettled).toBe(false);

    heldOwners.resolve([]);
    const summary = await summaryPromise;
    expect(ownerReadSettled).toBe(true);
    expect(summary.comparison?.deltas.sessions).toBe(100);
  }, 10_000);

  it("measures the comparison read against a published latency budget", async () => {
    installTwoPeriodDb();

    await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: PRIOR_COMPARISON_FILTERS,
    });

    expect(comparisonLatencySamples()).toEqual([
      {
        metric: SESSIONS_USAGE_COMPARISON_LATENCY_METRIC,
        organizationId: "org-1",
        viewerScope: expect.any(String),
        value: expect.any(Number),
        budgetMs: 1500,
      },
    ]);
  });

  it("publishes no comparison-latency sample when no comparison was asked for", async () => {
    installTwoPeriodDb();

    await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: { startDate: CURRENT_START, endDate: CURRENT_END },
    });

    expect(comparisonLatencySamples()).toHaveLength(0);
  });

  it("bounds the emission to one sample per org window and rolls the suppressed reads up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date("2026-07-15T12:00:00.000Z"));
      await readComparison();
      await readComparison();

      expect(comparisonLatencySamples()).toHaveLength(1);

      vi.setSystemTime(
        new Date(Date.now() + FIXED_WINDOW_EMISSION_WINDOW_MS + 1)
      );
      await readComparison();

      expect(comparisonLatencySamples()).toEqual([
        expect.objectContaining({ value: expect.any(Number), budgetMs: 1500 }),
        {
          metric: SESSIONS_USAGE_COMPARISON_LATENCY_METRIC,
          organizationId: "org-1",
          viewerScope: expect.any(String),
          occurrences: 1,
          aggregated: true,
          flushedBy: EmissionRollupCause.Window,
        },
        expect.objectContaining({ value: expect.any(Number), budgetMs: 1500 }),
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

function readComparison() {
  installTwoPeriodDb();
  return agentSessionsService.getUsageSummary({
    organizationId: "org-1",
    filters: PRIOR_COMPARISON_FILTERS,
  });
}

function boundValueAfter(
  statement: { sql: string; values: unknown[] } | undefined,
  marker: string
): unknown {
  const at = statement?.sql.indexOf(marker) ?? -1;
  if (!statement || at === -1) {
    return undefined;
  }
  const preceding = statement.sql.slice(0, at + marker.length).split("?");
  return statement.values[preceding.length - 1];
}
