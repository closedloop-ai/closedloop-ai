import type { Prisma } from "@repo/database";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dueRollupOrganizationRow } from "@/__tests__/support/branches/branch-analytics-rollup.test-helpers";
import {
  BRANCH_ANALYTICS_ROLLUP_LAG_CEILING_MS,
  type BranchAnalyticsRollupBatchSummary,
  BranchAnalyticsRollupState,
} from "./branch-analytics-rollup-contract";

const mocks = vi.hoisted(() => {
  const withDb = vi.fn();
  const withDbTx = vi.fn();
  const dueQuery = vi.fn();
  const failureRecordExecute = vi.fn();
  return { dueQuery, failureRecordExecute, withDb, withDbTx };
});

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  return {
    ...actual,
    withDb: Object.assign(mocks.withDb, { tx: mocks.withDbTx }),
  };
});

import { refreshDueBranchAnalyticsRollups } from "./branch-analytics-rollup";

const NOW = new Date("2026-09-02T15:00:00.000Z");
const ROLLED_UP_AT = new Date(NOW.getTime() - 60 * 60 * 1000);
const DUE_INTERVAL_MS = 4 * 60 * 1000;
const DEFAULT_ORGANIZATION_LIMIT = 100;
const LAG_CEILING_SECONDS = BRANCH_ANALYTICS_ROLLUP_LAG_CEILING_MS / 1000;

describe("due Branch analytics rollup refresh defaulting and rollup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.withDb.mockImplementation((callback) =>
      callback({
        $executeRaw: mocks.failureRecordExecute,
        $queryRaw: mocks.dueQuery,
      })
    );
    mocks.failureRecordExecute.mockResolvedValue(1);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults now to the current clock and probes one past the default organizationLimit of 100 in the due-organization query, then returns an empty summary without entering the per-org refresh loop", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mocks.dueQuery.mockResolvedValue([]);

    const summary = await refreshDueBranchAnalyticsRollups({});

    const staleBefore = new Date(NOW.getTime() - DUE_INTERVAL_MS);
    const probeLimit = DEFAULT_ORGANIZATION_LIMIT + 1;
    expect(dueQueryValues()).toEqual([
      BranchAnalyticsRollupState.Fresh,
      staleBefore,
      LAG_CEILING_SECONDS,
      probeLimit,
      probeLimit,
      probeLimit,
    ]);
    expect(summary).toEqual({
      organizations: 0,
      batches: 0,
      sessionsRefreshed: 0,
      upsertedRows: 0,
      completeOrganizations: 0,
      incompleteOrganizations: 0,
      failedOrganizations: 0,
      failureCategories: [],
      failures: [],
      maxLagSeconds: null,
      organizationLimitReached: false,
      budgetExhausted: false,
      oldestDueAsOfAgeMs: null,
      neverRolledUpOrganizations: 0,
    });
    expect(mocks.withDbTx).not.toHaveBeenCalled();
  });

  it("reports a null cron-level maxLagSeconds when the only refreshed organization reports no lag, rather than a measured zero", async () => {
    mocks.dueQuery.mockResolvedValue([
      dueRollupOrganizationRow("org-null-lag", ROLLED_UP_AT),
    ]);
    mocks.withDbTx.mockResolvedValueOnce(
      batchSummary("org-null-lag", true, 1, 1, null)
    );

    const summary = await refreshDueBranchAnalyticsRollups({
      now: NOW,
      organizationLimit: 1,
    });

    expect(summary.maxLagSeconds).toBeNull();
    expect(summary.batches).toBe(1);
  });

  it("keeps the highest reported lag as the maximum and still counts a null-lag organization as a completed batch", async () => {
    mocks.dueQuery.mockResolvedValue([
      dueRollupOrganizationRow("org-null-lag", ROLLED_UP_AT),
      dueRollupOrganizationRow("org-known-lag", ROLLED_UP_AT),
    ]);
    mocks.withDbTx
      .mockResolvedValueOnce(batchSummary("org-null-lag", true, 1, 1, null))
      .mockResolvedValueOnce(batchSummary("org-known-lag", true, 1, 1, 42));

    const summary = await refreshDueBranchAnalyticsRollups({
      now: NOW,
      organizationLimit: 2,
    });

    expect(summary.maxLagSeconds).toBe(42);
    expect(summary.batches).toBe(2);
    expect(summary.failedOrganizations).toBe(0);
    expect(dueQueryValues()).toContain(3);
  });
});

function dueQueryValues(): unknown[] {
  const sql = mocks.dueQuery.mock.calls.at(0)?.at(0) as Prisma.Sql | undefined;
  return sql?.values ?? [];
}

function batchSummary(
  organizationId: string,
  complete: boolean,
  sessionsRefreshed: number,
  upsertedRows: number,
  lagSeconds: number | null
): BranchAnalyticsRollupBatchSummary {
  return {
    organizationId,
    sessionsRefreshed,
    deletedRows: sessionsRefreshed,
    upsertedRows,
    complete,
    lagSeconds,
    sourceWatermarkEventCreatedAt: NOW,
    materializedThroughEventCreatedAt: NOW,
  };
}
