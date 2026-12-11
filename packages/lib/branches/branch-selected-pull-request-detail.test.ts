import {
  type BranchPageDetail,
  BranchStatus,
} from "@repo/api/src/types/branch";
import type { BranchSelectedPullRequestDetailResponse } from "@repo/api/src/types/branch-selected-pull-request-detail";
import { describe, expect, it } from "vitest";
import { calculateBranchSelectedCycleMetrics } from "./branch-detail-outcomes";
import { mergeBranchPullRequestDetail } from "./branch-selected-pull-request-detail";

type Metrics = NonNullable<BranchPageDetail["canonicalMetrics"]>;

const STALE = { value: 999_999 };
const METRICS = {
  totalCostUsd: { value: 7 },
  leadTimeMs: STALE,
  abandonmentTimeMs: STALE,
  idleTimeMs: STALE,
} as unknown as Metrics;
const OTHER_METRICS = {
  ...METRICS,
  totalCostUsd: { value: 8 },
} as unknown as Metrics;
const NULL_CYCLE_METRICS = calculateBranchSelectedCycleMetrics(undefined, null);

function branch(extra: Partial<BranchPageDetail>): BranchPageDetail {
  return { branchName: "feat/x", ...extra } as unknown as BranchPageDetail;
}

function selection(
  extra: Partial<BranchSelectedPullRequestDetailResponse>
): BranchSelectedPullRequestDetailResponse {
  return extra as unknown as BranchSelectedPullRequestDetailResponse;
}

const CANONICAL_SELECTION = {
  pullRequests: [],
  status: BranchStatus.Open,
  selectedPullRequest: null,
  changes: null,
} as unknown as BranchSelectedPullRequestDetailResponse["canonicalSelection"];

function projection(metrics: Metrics | undefined) {
  return {
    common: {},
    list: {},
    ...(metrics ? { detail: { metrics, keep: "detail" } } : {}),
  } as unknown as BranchPageDetail["canonicalProjection"];
}

describe("mergeBranchPullRequestDetail", () => {
  it("leaves metrics alone when the selection read no cycle", () => {
    const merged = mergeBranchPullRequestDetail(
      branch({ canonicalMetrics: METRICS }),
      selection({})
    );
    expect(merged.canonicalMetrics).toEqual(METRICS);
    expect(merged.canonicalMetrics?.leadTimeMs).toBe(STALE);
  });

  it("does not invent metrics for a branch with none", () => {
    const merged = mergeBranchPullRequestDetail(
      branch({ canonicalProjection: projection(undefined) }),
      selection({ canonicalMetricCycle: null })
    );
    expect(merged.canonicalMetrics).toBeUndefined();
  });

  it("recomputes only the cycle fields, even for a null cycle", () => {
    const merged = mergeBranchPullRequestDetail(
      branch({ canonicalMetrics: METRICS }),
      selection({ canonicalMetricCycle: null })
    );
    expect(merged.canonicalMetrics?.totalCostUsd).toEqual({ value: 7 });
    expect(merged.canonicalMetrics?.leadTimeMs).toEqual(
      NULL_CYCLE_METRICS.leadTimeMs
    );
    expect(merged.canonicalMetrics?.abandonmentTimeMs).toEqual(
      NULL_CYCLE_METRICS.abandonmentTimeMs
    );
    expect(merged.canonicalMetrics?.idleTimeMs).toEqual(
      NULL_CYCLE_METRICS.idleTimeMs
    );
    expect(merged.canonicalMetrics?.leadTimeMs).not.toBe(STALE);
    expect(merged.canonicalProjection).toBeUndefined();
  });

  it("falls back to the projection's metrics and writes the result to both", () => {
    const merged = mergeBranchPullRequestDetail(
      branch({ canonicalProjection: projection(OTHER_METRICS) }),
      selection({
        canonicalMetricCycle: null,
        canonicalSelection: CANONICAL_SELECTION,
      })
    );
    expect(merged.canonicalMetrics?.totalCostUsd).toEqual({ value: 8 });
    expect(merged.canonicalProjection?.detail?.metrics).toBe(
      merged.canonicalMetrics
    );
    expect(merged.canonicalProjection?.detail).toHaveProperty("keep", "detail");
    expect(merged.canonicalProjection?.list.status).toBe(BranchStatus.Open);
  });

  it("prefers the branch's metrics over the projection's", () => {
    const merged = mergeBranchPullRequestDetail(
      branch({
        canonicalMetrics: METRICS,
        canonicalProjection: projection(OTHER_METRICS),
      }),
      selection({
        canonicalMetricCycle: null,
        canonicalSelection: CANONICAL_SELECTION,
      })
    );
    expect(merged.canonicalMetrics?.totalCostUsd).toEqual({ value: 7 });
    expect(merged.canonicalProjection?.detail?.metrics?.totalCostUsd).toEqual({
      value: 7,
    });
  });

  it("adds no detail to a projection that has none", () => {
    const merged = mergeBranchPullRequestDetail(
      branch({
        canonicalMetrics: METRICS,
        canonicalProjection: projection(undefined),
      }),
      selection({
        canonicalMetricCycle: null,
        canonicalSelection: CANONICAL_SELECTION,
      })
    );
    expect(merged.canonicalMetrics?.leadTimeMs).not.toBe(STALE);
    expect(merged.canonicalProjection).toBeDefined();
    expect(merged.canonicalProjection?.detail).toBeUndefined();
  });

  it("drops the projection when the selection carries no canonical selection", () => {
    const merged = mergeBranchPullRequestDetail(
      branch({
        canonicalMetrics: METRICS,
        canonicalProjection: projection(OTHER_METRICS),
      }),
      selection({ canonicalMetricCycle: null })
    );
    expect(merged.canonicalProjection).toBeUndefined();
    expect(merged.canonicalMetrics?.totalCostUsd).toEqual({ value: 7 });
  });
});
