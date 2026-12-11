import type { UsageComparisonWindow } from "@repo/api/src/utils/session-usage-comparison";
import { Prisma } from "@repo/database";
import type { LimitFunction } from "p-limit";
import pLimit from "p-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AgentSessionDeliveryMetrics,
  MergedPrBranchRef,
} from "@/lib/agent-session-delivery-metrics";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import { MergedPrBranchAdmissionKind } from "@/lib/session-pr-links";
import type { SessionPopulation } from "@/lib/session-pr-links-sql";
import type { NumeratorBranchCohort } from "./loc-per-dollar-coverage";
import type { SessionUsageInput } from "./records";
import type { SessionSummaryCohort } from "./session-summary-cohort";

type DeliveryCall = {
  population: SessionPopulation;
  costUsd: number | null;
  mergeWindow: { start: number; end: number } | null;
};
const deliveryCalls: DeliveryCall[] = [];
const compiledInputs: SessionUsageInput[] = [];
const compiledCohorts: SessionSummaryCohort[] = [];

const WINDOWED_TOTAL_COST = 42;

vi.mock("./session-summary-cohort", async () => {
  const actual = await vi.importActual<
    typeof import("./session-summary-cohort")
  >("./session-summary-cohort");
  return {
    ...actual,
    compileSessionSummaryCohorts: vi.fn((input: SessionUsageInput) => {
      compiledInputs.push(input);
      const cohort = sentinelCohort(input);
      compiledCohorts.push(cohort);
      return Promise.resolve({ cohort, excluding: () => cohort });
    }),
  };
});

const collectCalls: SessionPopulation[] = [];
const collectReadWindows: ({ start: number; end: number } | null)[] = [];
const collectOrganizationIds: string[] = [];
const collectLimiters: (LimitFunction | undefined)[] = [];
const coverageLimiters: (LimitFunction | undefined)[] = [];
const SNAPSHOT_LIMITER = pLimit(1);
type SentinelPr = { __population: SessionPopulation };

vi.mock("@/lib/agent-session-delivery-metrics", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/agent-session-delivery-metrics")
  >("@/lib/agent-session-delivery-metrics");
  return {
    ...actual,
    collectMergedPrsForScope: vi.fn(
      async (
        organizationId: string,
        population: SessionPopulation,
        mergedWithin: { start: number; end: number } | null = null,
        limiter?: LimitFunction,
        continueOnSnapshot?: (
          mergedBranches: readonly MergedPrBranchRef[],
          oneAtATime: LimitFunction
        ) => Promise<unknown>
      ) => {
        collectOrganizationIds.push(organizationId);
        collectCalls.push(population);
        collectReadWindows.push(mergedWithin);
        collectLimiters.push(limiter);
        const mergedBranches: MergedPrBranchRef[] = [
          {
            branchArtifactId: MERGED_BRANCH_ID,
            mergedAtMs: Date.parse(START),
            admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
            prIdentity: MERGED_PR_IDENTITY,
          },
        ];
        return {
          prs: [{ __population: population }],
          mergedBranches,
          continued: await continueOnSnapshot?.(
            mergedBranches,
            SNAPSHOT_LIMITER
          ),
        };
      }
    ),
    computeDeliveryMetricsFromPrs: vi.fn(
      (
        prs: SentinelPr[],
        costUsd: number | null,
        mergeWindow: { start: number; end: number } | null
      ): AgentSessionDeliveryMetrics => {
        deliveryCalls.push({
          population: prs[0].__population,
          costUsd,
          mergeWindow,
        });
        return {
          mergedPrCount: 1,
          medianPrSize: null,
          mergedLocPerDollar: null,
        };
      }
    ),
  };
});

const coverageDenominators: SessionPopulation[] = [];
const coverageCohorts: NumeratorBranchCohort[] = [];
const MERGED_BRANCH_ID = "branch-artifact-merged";
const MERGED_PR_IDENTITY = "acme/repo#7";
vi.mock("./loc-per-dollar-coverage", async () => {
  const actual = await vi.importActual<
    typeof import("./loc-per-dollar-coverage")
  >("./loc-per-dollar-coverage");
  return {
    ...actual,
    readLocPerDollarCoverageCounts: vi.fn(
      (
        _organizationId: string,
        cohort: NumeratorBranchCohort,
        _delivery: SessionPopulation,
        denominator: SessionPopulation,
        limiter?: LimitFunction
      ) => {
        coverageCohorts.push(cohort);
        coverageDenominators.push(denominator);
        coverageLimiters.push(limiter);
        return Promise.resolve({
          numeratorSessionCount: 0,
          coveredNumeratorSessionCount: 0,
          migrationPendingSessionCount: 0,
          unrevisionedSessionCount: 0,
        });
      }
    ),
  };
});

const DENOMINATOR: SessionPopulation = {
  containsSql: (sessionId) =>
    Prisma.sql`denominator_sentinel_contains(${sessionId})`,
};

const { collectDeliveryPrScope, foldDeliverySummaryMetricsWithPrior } =
  await import("./delivery-metrics");
const { sessionSummaryCohortRecords } = await import(
  "./session-summary-cohort"
);

async function computeDeliverySummaryMetricsWithPrior(
  input: SessionUsageInput,
  priorWindow: UsageComparisonWindow | null,
  windowedApiCost: number | null
) {
  return foldDeliverySummaryMetricsWithPrior(
    await collectDeliveryPrScope(input, DENOMINATOR, priorWindow),
    priorWindow,
    windowedApiCost
  );
}

function computeCurrentDeliveryMetrics(input: SessionUsageInput) {
  return computeDeliverySummaryMetricsWithPrior(
    input,
    null,
    WINDOWED_TOTAL_COST
  );
}

const START = "2026-07-01T00:00:00Z";
const END = "2026-07-31T23:59:59Z";

function usageInput(
  filters: Partial<SessionUsageInput["filters"]>
): SessionUsageInput {
  return {
    organizationId: "org-1",
    filters: filters as SessionUsageInput["filters"],
  };
}

beforeEach(() => {
  deliveryCalls.length = 0;
  compiledInputs.length = 0;
  compiledCohorts.length = 0;
  collectCalls.length = 0;
  collectReadWindows.length = 0;
  collectOrganizationIds.length = 0;
  collectLimiters.length = 0;
  coverageLimiters.length = 0;
});

describe("delivery scope (FEA-4295)", () => {
  it("STRIPS the session-activity date window from the delivery scope so an older-than-window session's in-window merge is reachable", async () => {
    await computeCurrentDeliveryMetrics(
      usageInput({ startDate: START, endDate: END, harness: "claude" })
    );

    const scopeInput = compiledInputs.at(-1);
    expect(scopeInput?.filters.startDate).toBeUndefined();
    expect(scopeInput?.filters.endDate).toBeUndefined();
    expect(scopeInput?.filters.harness).toBe("claude");

    expect(deliveryCalls.at(-1)?.mergeWindow).toEqual({
      start: Date.parse(START),
      end: Date.parse(END),
    });
  });

  it("passes the delivery population unmodified (facets preserved) to the engine", async () => {
    await computeCurrentDeliveryMetrics(
      usageInput({ startDate: START, endDate: END, harness: "codex" })
    );

    const call = deliveryCalls.at(-1);
    const cohort = compiledCohorts.at(-1);
    if (!(call && cohort)) {
      throw new Error("the delivery engine was never called");
    }
    const records = sessionSummaryCohortRecords(cohort);
    const probeId = Prisma.sql`probe.id`;
    const membership = call.population.containsSql(probeId);
    expect(membership).toEqual(records.containsSql(probeId));
    expect(membership.values).toContain("codex");
    expect(membership.values).not.toContain(START);
    expect(collectOrganizationIds.at(-1)).toBe("org-1");
  });

  it("divides by the caller's IN-WINDOW spend, never a cost re-derived over the date-window-stripped scope (ISS-6398)", async () => {
    await computeCurrentDeliveryMetrics(
      usageInput({ startDate: START, endDate: END, harness: "claude" })
    );

    const call = deliveryCalls.at(-1);
    if (!call) {
      throw new Error("the delivery engine was never called");
    }
    expect(call.costUsd).toBe(WINDOWED_TOTAL_COST);
    expect(
      call.population.containsSql(Prisma.sql`probe.id`).values
    ).not.toContain(START);
  });

  it("with NO date range selected compiles the usage filters as-is and passes a null (all-time) window", async () => {
    await computeCurrentDeliveryMetrics(usageInput({ harness: "claude" }));

    expect(compiledInputs.at(-1)?.filters).toEqual({ harness: "claude" });
    expect(deliveryCalls.at(-1)?.mergeWindow).toBeNull();
  });
});

describe("computeDeliverySummaryMetricsWithPrior — prior merged-PR count (ISS-5809)", () => {
  const PRIOR = {
    startDate: "2026-06-01T00:00:00Z",
    endDate: "2026-06-30T23:59:59Z",
  };

  it("collects the merged-PR set ONCE and evaluates it against both windows", async () => {
    const { priorMergedPrCount } = await computeDeliverySummaryMetricsWithPrior(
      usageInput({ startDate: START, endDate: END, harness: "claude" }),
      PRIOR,
      WINDOWED_TOTAL_COST
    );

    expect(collectCalls).toHaveLength(1);
    expect(deliveryCalls).toHaveLength(2);
    expect(deliveryCalls[0].population).toBe(deliveryCalls[1].population);
    expect(deliveryCalls[0].costUsd).toBe(WINDOWED_TOTAL_COST);
    expect(deliveryCalls[1].costUsd).toBeNull();

    expect(deliveryCalls[0].mergeWindow).toEqual({
      start: Date.parse(START),
      end: Date.parse(END),
    });
    expect(deliveryCalls[1].mergeWindow).toEqual({
      start: Date.parse(PRIOR.startDate),
      end: Date.parse(PRIOR.endDate),
    });
    expect(priorMergedPrCount).toBe(1);
  });

  it("computes no prior count, and no second window, when no prior window is given", async () => {
    const { metrics, priorMergedPrCount } =
      await computeDeliverySummaryMetricsWithPrior(
        usageInput({ startDate: START, endDate: END }),
        null,
        WINDOWED_TOTAL_COST
      );

    expect(deliveryCalls).toHaveLength(1);
    expect(priorMergedPrCount).toBeNull();
    expect(metrics.mergedPrCount).toBe(1);
  });

  it("hands the coverage probe the caller's denominator population, not the delivery scope (ISS-7705)", async () => {
    coverageDenominators.length = 0;
    coverageCohorts.length = 0;
    const input = usageInput({ startDate: START, endDate: END });

    const scope = await collectDeliveryPrScope(input, DENOMINATOR, null);

    expect(coverageDenominators).toEqual([DENOMINATOR]);
    expect(coverageCohorts).toHaveLength(1);
    expect([...(coverageCohorts[0]?.keys() ?? [])]).toEqual([MERGED_BRANCH_ID]);
    expect([
      ...(coverageCohorts[0]?.get(MERGED_BRANCH_ID)?.identities ?? []),
    ]).toEqual([MERGED_PR_IDENTITY]);
    expect(collectCalls.at(-1)).not.toBe(DENOMINATOR);
    expect(scope.coverageProbed).toBe(true);
    expect(scope.coverageCounts).not.toBeNull();
  });

  it("hands the caller's one limiter to the snapshot read and the snapshot's to the probe (ISS-6136, ISS-7694)", async () => {
    const limiter = createDbFanoutLimiter();

    await collectDeliveryPrScope(
      usageInput({ startDate: START, endDate: END }),
      DENOMINATOR,
      null,
      limiter
    );

    expect(collectLimiters).toEqual([limiter]);
    expect(coverageLimiters).toEqual([SNAPSHOT_LIMITER]);
  });

  it("probes on the snapshot's limiter when the caller has none", async () => {
    await collectDeliveryPrScope(
      usageInput({ startDate: START, endDate: END }),
      DENOMINATOR,
      null
    );

    expect(collectLimiters).toEqual([undefined]);
    expect(coverageLimiters).toEqual([SNAPSHOT_LIMITER]);
  });
});

describe("delivery read window (ISS-9924)", () => {
  it("bounds the merged-PR read to the span of the current and prior windows the folds evaluate", async () => {
    const priorWindow = {
      startDate: "2026-06-01T00:00:00.000Z",
      endDate: "2026-06-30T23:59:59.000Z",
    };

    await computeDeliverySummaryMetricsWithPrior(
      usageInput({ startDate: START, endDate: END }),
      priorWindow,
      WINDOWED_TOTAL_COST
    );

    expect(collectReadWindows).toEqual([
      { start: Date.parse(priorWindow.startDate), end: Date.parse(END) },
    ]);
  });

  it("bounds the read to the current window alone when no prior window is compared", async () => {
    await computeCurrentDeliveryMetrics(
      usageInput({ startDate: START, endDate: END })
    );

    expect(collectReadWindows).toEqual([
      { start: Date.parse(START), end: Date.parse(END) },
    ]);
  });

  it("keeps the all-time read when the current range is unbounded", async () => {
    await computeDeliverySummaryMetricsWithPrior(
      usageInput({}),
      { startDate: START, endDate: END },
      WINDOWED_TOTAL_COST
    );

    expect(collectReadWindows).toEqual([null]);
  });
});

function sentinelCohort(input: SessionUsageInput): SessionSummaryCohort {
  const { harness, startDate, endDate } = input.filters;
  const whereSql = Prisma.sql`s.harness = ${harness ?? null} AND s.start_date = ${startDate ?? null} AND s.end_date = ${endDate ?? null}`;
  return {
    fromSql: Prisma.sql`cohort_sentinel s`,
    whereSql,
    idSql: Prisma.sql`SELECT s.id FROM cohort_sentinel s WHERE ${whereSql}`,
  };
}
