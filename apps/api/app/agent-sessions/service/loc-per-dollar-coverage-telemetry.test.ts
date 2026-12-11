import {
  METERED_BILLING_MODES,
  SUBSCRIPTION_BILLING_MODES,
} from "@repo/api/src/types/billing-mode";
import type { LimitFunction } from "p-limit";
import pLimit from "p-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAgentSessionDbMock,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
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

vi.mock("@/lib/agent-session-delivery-metrics", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/agent-session-delivery-metrics")
    >();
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
        if (deliveryState.empty) {
          return { prs: [], mergedBranches: [] };
        }
        const mergedBranches: MergedPrBranchRef[] = [
          {
            branchArtifactId: "branch-1",
            mergedAtMs: 0,
            admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
            prIdentity: "acme/repo#7",
          },
        ];
        return {
          prs: [
            {
              state: "merged",
              createdAt: 0,
              mergedAt: 0,
              closedAt: null,
              additions: 500,
              deletions: 100,
              enriched: true,
              observedAt: 0,
            },
          ],
          mergedBranches,
          continued: await continueOnSnapshot?.(mergedBranches, pLimit(1)),
        };
      }
    ),
  };
});

const deliveryState = vi.hoisted(() => ({ empty: false }));

const coverageCounts = vi.hoisted(() => ({
  numeratorSessionCount: 6,
  coveredNumeratorSessionCount: 2,
  migrationPendingSessionCount: 0,
  unrevisionedSessionCount: 0,
}));

const probeState = vi.hoisted(() => ({ failed: false }));

vi.mock("./loc-per-dollar-coverage", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./loc-per-dollar-coverage")>();
  return {
    ...actual,
    readLocPerDollarCoverageCounts: vi.fn(() =>
      Promise.resolve(probeState.failed ? null : coverageCounts)
    ),
  };
});

const COVERAGE_METRIC = "agent_sessions.dashboard.loc_per_dollar_coverage";

const ORGANIZATION_ID = "org-7705";
const DENOMINATOR_SESSION_COUNT = 40;
const SUBSCRIPTION_COST = 300;
const API_COST = 25;
const TOTAL_COST = SUBSCRIPTION_COST + API_COST;

const [SUBSCRIPTION_MODE] = [...SUBSCRIPTION_BILLING_MODES];
const [METERED_MODE] = [...METERED_BILLING_MODES];

function installDbWithCohort() {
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
        _min: { sessionStartedAt: new Date(0) },
        _max: { sessionStartedAt: new Date(0) },
      },
      costLedgers: [
        {
          billingMode: SUBSCRIPTION_MODE,
          _sum: { estimatedCost: SUBSCRIPTION_COST },
        },
        {
          billingMode: METERED_MODE,
          _sum: { estimatedCost: API_COST },
        },
      ],
    }),
    computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    loop: { findMany: vi.fn().mockResolvedValue([]) },
  });
}

function emittedCoverageMetric(): Record<string, unknown> | undefined {
  return mocks.emitTelemetryMetric.mock.calls
    .map(([payload]) => payload as Record<string, unknown>)
    .find((payload) => payload.metric === COVERAGE_METRIC);
}

describe("ISS-7705 AC2 — coverage populations exposed to telemetry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deliveryState.empty = false;
    probeState.failed = false;
    coverageCounts.migrationPendingSessionCount = 0;
    coverageCounts.unrevisionedSessionCount = 0;
    coverageCounts.numeratorSessionCount = 6;
    coverageCounts.coveredNumeratorSessionCount = 2;
  });

  it("emits the numerator, denominator, excluded count and both sides of the cost basis", async () => {
    installDbWithCohort();

    await agentSessionsService.getUsageSummary({
      organizationId: ORGANIZATION_ID,
      filters: {},
    });

    const emitted = emittedCoverageMetric();
    expect(emitted).toBeDefined();
    expect(emitted).toMatchObject({
      metric: COVERAGE_METRIC,
      organizationId: ORGANIZATION_ID,
      coverageState: "missing",
      numeratorSessionCount: 6,
      denominatorSessionCount: DENOMINATOR_SESSION_COUNT,
      excludedSessionCount: 4,
      costBasisCoveredUsd: TOTAL_COST,
      costBasisExcludedUsd: 0,
    });
  });

  it("publishes the verdict on the summary wire alongside the ratio", async () => {
    installDbWithCohort();

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: ORGANIZATION_ID,
      filters: {},
    });

    expect(summary.mergedLocPerDollarCoverage).toMatchObject({
      state: "missing",
      excludedSessionCount: 4,
      costBasisExcludedUsd: 0,
    });
    expect(summary.mergedLocPerDollar).not.toBeNull();
  });

  it("still returns a usable summary, with the ratio declined, when the coverage probe fails", async () => {
    probeState.failed = true;
    installDbWithCohort();

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: ORGANIZATION_ID,
      filters: {},
    });

    expect(summary.totalSessions).toBe(DENOMINATOR_SESSION_COUNT);
    expect(summary.totalEstimatedCost).toBe(TOTAL_COST);
    expect(summary.mergedLocPerDollarCoverage?.state).toBe("failed");
    expect(emittedCoverageMetric()).toMatchObject({
      coverageState: "failed",
    });
  });

  it("publishes NO verdict and emits nothing when the scope has no merged PRs to gate", async () => {
    deliveryState.empty = true;
    installDbWithCohort();

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: ORGANIZATION_ID,
      filters: {},
    });

    expect(summary.mergedLocPerDollarCoverage).toBeUndefined();
    expect("mergedLocPerDollarCoverage" in summary).toBe(false);
    expect(emittedCoverageMetric()).toBeUndefined();
  });

  it("reports the staged-replacement verdict when a numerator session is mid-rebuild", async () => {
    coverageCounts.coveredNumeratorSessionCount = 6;
    coverageCounts.migrationPendingSessionCount = 1;
    installDbWithCohort();

    await agentSessionsService.getUsageSummary({
      organizationId: ORGANIZATION_ID,
      filters: {},
    });

    expect(emittedCoverageMetric()).toMatchObject({
      coverageState: "migration_pending",
      excludedSessionCount: 0,
    });
  });
});
