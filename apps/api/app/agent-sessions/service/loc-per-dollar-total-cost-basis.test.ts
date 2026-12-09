import { NormalizedPrState } from "@repo/api/src/insights/delivery-kpis/normalized-rows";
import {
  METERED_BILLING_MODES,
  SUBSCRIPTION_BILLING_MODES,
} from "@repo/api/src/types/billing-mode";
import { LocPerDollarCoverageState } from "@repo/api/src/types/loc-per-dollar-coverage";
import type { LimitFunction } from "p-limit";
import pLimit from "p-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAgentSessionDbMock,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { sessionSummarySqlMock } from "@/__tests__/support/agent-sessions/session-summary-sql.test-mocks";
import type { MergedPrBranchRef } from "@/lib/agent-session-delivery-metrics";
import { MergedPrBranchAdmissionKind } from "@/lib/session-pr-links";
import { agentSessionsService } from "../service";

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

const ORGANIZATION_ID = "org-6526";

const START = "2026-07-01T00:00:00Z";
const END = "2026-07-31T23:59:59Z";

const SUBSCRIPTION_COST = 90;
const METERED_COST = 30;
const TOTAL_COST = 120;

const IN_WINDOW_LINES = 600;
const OUT_OF_WINDOW_ADDITIONS = 3000;

const EXPECTED_LOC_PER_DOLLAR_TOTAL_BASIS = 5;
const DENOMINATOR_SESSION_COUNT = 12;
const NUMERATOR_BRANCH_ID = "branch-artifact-in-window";
const NUMERATOR_PR_IDENTITY = "acme/repo#61";

const [SUBSCRIPTION_MODE] = [...SUBSCRIPTION_BILLING_MODES];
const [METERED_MODE] = [...METERED_BILLING_MODES];

vi.mock("@/lib/agent-session-delivery-metrics", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/agent-session-delivery-metrics")
    >();
  const inWindowMergedAt = Date.parse("2026-07-15T00:00:00Z");
  const outOfWindowMergedAt = Date.parse("2026-06-15T00:00:00Z");
  return {
    ...actual,
    collectMergedPrsForScope: vi.fn(
      async (
        _organizationId: unknown,
        _population: unknown,
        _mergedWithin: unknown,
        _limiter: unknown,
        continueOnSnapshot?: (
          mergedBranches: readonly MergedPrBranchRef[],
          oneAtATime: LimitFunction
        ) => Promise<unknown>
      ) => {
        const mergedBranches: MergedPrBranchRef[] = [
          {
            branchArtifactId: NUMERATOR_BRANCH_ID,
            mergedAtMs: inWindowMergedAt,
            admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
            prIdentity: NUMERATOR_PR_IDENTITY,
          },
        ];
        return {
          prs: [
            {
              state: NormalizedPrState.Merged,
              createdAt: inWindowMergedAt,
              mergedAt: inWindowMergedAt,
              closedAt: null,
              additions: 400,
              deletions: 200,
              enriched: true,
              observedAt: inWindowMergedAt,
            },
            {
              state: NormalizedPrState.Merged,
              createdAt: outOfWindowMergedAt,
              mergedAt: outOfWindowMergedAt,
              closedAt: null,
              additions: OUT_OF_WINDOW_ADDITIONS,
              deletions: 0,
              enriched: true,
              observedAt: outOfWindowMergedAt,
            },
          ],
          mergedBranches,
          continued: await continueOnSnapshot?.(mergedBranches, pLimit(1)),
        };
      }
    ),
  };
});

vi.mock("./loc-per-dollar-coverage", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./loc-per-dollar-coverage")>();
  return {
    ...actual,
    readLocPerDollarCoverageCounts: vi.fn(() =>
      Promise.resolve({
        numeratorSessionCount: 3,
        coveredNumeratorSessionCount: 3,
        migrationPendingSessionCount: 0,
        unrevisionedSessionCount: 0,
      })
    ),
  };
});

function installCostSnapshot() {
  installDb({
    sessionDetail: buildAgentSessionDbMock(),
    $queryRaw: sessionSummarySqlMock({
      totals: {
        _count: { _all: DENOMINATOR_SESSION_COUNT },
        _sum: {
          inputTokens: 100,
          outputTokens: 100,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          estimatedCost: TOTAL_COST,
        },
        _min: { sessionStartedAt: new Date(START) },
        _max: { sessionStartedAt: new Date(END) },
      },
      costLedgers: [
        {
          billingMode: SUBSCRIPTION_MODE,
          _sum: { estimatedCost: SUBSCRIPTION_COST },
        },
        {
          billingMode: METERED_MODE,
          _sum: { estimatedCost: METERED_COST },
        },
      ],
    }),
    computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
  });
}

function readSummary() {
  return agentSessionsService.getUsageSummary({
    organizationId: ORGANIZATION_ID,
    filters: { startDate: START, endDate: END },
  });
}

describe("ISS-6526 — merged LOC/$ divides by the in-window TOTAL session cost", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installCostSnapshot();
  });

  it("divides the in-window merged lines by the total estimated cost", async () => {
    const summary = await readSummary();

    expect(summary.mergedLocPerDollar).toBe(
      EXPECTED_LOC_PER_DOLLAR_TOTAL_BASIS
    );
    expect(summary.totalEstimatedCost).toBe(TOTAL_COST);
    expect(summary.apiEstimatedCost).toBe(METERED_COST);
  });

  it("keeps the numerator bounded by the SAME selected range as the divisor", async () => {
    const summary = await readSummary();

    expect(summary.mergedLocPerDollar).toBe(
      EXPECTED_LOC_PER_DOLLAR_TOTAL_BASIS
    );
    expect(summary.mergedPrCount).toBe(1);
    expect(summary.medianPrSize).toBe(IN_WINDOW_LINES);
  });

  it("publishes the basis it divided by, so a skewed client is not left inferring it", async () => {
    const summary = await readSummary();

    expect(summary.mergedLocPerDollarBasis).toBe(
      "merged_lines_over_total_cost"
    );
    expect(summary.mergedLocPerDollar).toBe(
      EXPECTED_LOC_PER_DOLLAR_TOTAL_BASIS
    );
    expect(JSON.parse(JSON.stringify(summary)).mergedLocPerDollarBasis).toBe(
      "merged_lines_over_total_cost"
    );
  });

  it("reports nothing excluded from the basis, so the coverage gate stops declining the card", async () => {
    const summary = await readSummary();

    expect(summary.mergedLocPerDollarCoverage).toMatchObject({
      state: LocPerDollarCoverageState.Complete,
      costBasisCoveredUsd: TOTAL_COST,
      costBasisExcludedUsd: 0,
    });
  });
});
