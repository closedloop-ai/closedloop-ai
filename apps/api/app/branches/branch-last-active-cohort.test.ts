import {
  BranchListCohortScope,
  branchLastActiveCohortSchema,
} from "@repo/api/src/types/branch-list-cohort";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmissionRollupCause,
  FIXED_WINDOW_EMISSION_WINDOW_MS,
} from "@/lib/observability/fixed-window-emission-throttle";
import {
  BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT,
  buildBranchLastActiveCohort,
  resetBranchLastActiveCohortThrottle,
} from "./branch-last-active-cohort";

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const EVENT = BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT;
const ORGANIZATION_ID = "org_last_active_cohort";
const EVALUATION_NOW = new Date("2026-07-03T05:00:00.000Z");
const CONTEXT = { organizationId: ORGANIZATION_ID };

function build(overrides: { total: number; cohortKey?: string }) {
  return buildBranchLastActiveCohort(
    {
      scope: BranchListCohortScope.RequestFilters,
      cohortKey: overrides.cohortKey ?? '{"status":["open"]}',
      evaluationNow: EVALUATION_NOW,
      total: overrides.total,
      retainedUnavailable: 0,
    },
    CONTEXT
  );
}

describe("buildBranchLastActiveCohort", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetBranchLastActiveCohortThrottle();
    vi.useFakeTimers();
    vi.setSystemTime(EVALUATION_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays silent on a well-formed cohort", () => {
    const cohort = build({ total: 4 });

    expect(log.warn).not.toHaveBeenCalled();
    expect(branchLastActiveCohortSchema.safeParse(cohort).success).toBe(true);
    expect(cohort.knownInWindow).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 4,
    });
  });

  it("stays silent on a zero-branch cohort, which is empty and not corrupt", () => {
    build({ total: 0 });

    expect(log.warn).not.toHaveBeenCalled();
  });

  it("reports a non-integer total, which the constructor cannot reject", () => {
    build({ total: 1.5 });

    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      EVENT,
      expect.objectContaining({
        organizationId: ORGANIZATION_ID,
        scope: BranchListCohortScope.RequestFilters,
        total: 1.5,
      })
    );
  });

  it("names the offending field so the producer bug is findable", () => {
    build({ total: 1.5 });

    const [, meta] = vi.mocked(log.warn).mock.calls[0] as [
      string,
      { issues: { code: string; path: string }[] },
    ];
    expect(meta.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["total"])
    );
  });

  it("reports a cohortKey past the schema's size bound", () => {
    build({ total: 2, cohortKey: "x".repeat(16_385) });

    expect(log.warn).toHaveBeenCalledWith(EVENT, expect.any(Object));
  });

  it("carries the cohortKey's length but never the key", () => {
    const cohortKey = `{"names":["${"secret-branch".repeat(1400)}"]}`;
    build({ total: 2, cohortKey });

    const [, meta] = vi.mocked(log.warn).mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(meta.cohortKeyLength).toBe(cohortKey.length);
    expect(JSON.stringify(meta)).not.toContain("secret-branch");
  });

  it("reports one repeated violation once, counting the rest", () => {
    const overflowKey = "x".repeat(16_385);
    build({ total: 2, cohortKey: overflowKey });
    build({ total: 2, cohortKey: overflowKey });
    build({ total: 2, cohortKey: overflowKey });

    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      EVENT,
      expect.objectContaining({ occurrences: 1 })
    );
  });

  it("flushes a quiet key's suppressed count on the next list request", () => {
    const overflowKey = "x".repeat(16_385);
    build({ total: 2, cohortKey: overflowKey });
    build({ total: 2, cohortKey: overflowKey });
    build({ total: 2, cohortKey: overflowKey });
    vi.mocked(log.warn).mockClear();

    vi.setSystemTime(
      new Date(EVALUATION_NOW.getTime() + FIXED_WINDOW_EMISSION_WINDOW_MS + 1)
    );
    buildBranchLastActiveCohort(
      {
        scope: BranchListCohortScope.RequestFilters,
        cohortKey: '{"status":["open"]}',
        evaluationNow: EVALUATION_NOW,
        total: 4,
        retainedUnavailable: 0,
      },
      { organizationId: "org_unrelated_reader" }
    );

    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      EVENT,
      expect.objectContaining({
        organizationId: ORGANIZATION_ID,
        occurrences: 2,
        aggregated: true,
        flushedBy: EmissionRollupCause.Expiry,
      })
    );
  });

  it("keeps a multi-issue violation on a single key", () => {
    build({ total: 1.5, cohortKey: "x".repeat(16_385) });

    const [, first] = vi.mocked(log.warn).mock.calls[0] as [
      string,
      { issues: { code: string; path: string }[] },
    ];
    expect(first.issues.length).toBeGreaterThan(1);

    build({ total: 1.5, cohortKey: "x".repeat(16_385) });

    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it("still reports a DIFFERENT violation inside the same window", () => {
    build({ total: 2, cohortKey: "x".repeat(16_385) });
    build({ total: 1.5 });

    expect(log.warn).toHaveBeenCalledTimes(2);
    const signatures = vi
      .mocked(log.warn)
      .mock.calls.map(([, meta]) =>
        (meta as { issues: { path: string }[] }).issues
          .map((issue) => issue.path)
          .join(",")
      );
    expect(signatures[0]).toContain("cohortKey");
    expect(signatures[1]).not.toContain("cohortKey");
    expect(signatures[0]).not.toEqual(signatures[1]);
  });

  it("returns the cohort untouched so the wire shape is unchanged", () => {
    const cohort = build({ total: 1.5 });

    expect(cohort.total).toBe(1.5);
    expect(cohort.knownInWindow).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 1.5,
    });
    expect(cohort.evaluationNow).toBe(EVALUATION_NOW.toISOString());
  });
});
